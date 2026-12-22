# Deployment

This document covers where Lazarus runs in production and how its parts connect.

| Part | Where it runs | Public address |
|---|---|---|
| Frontend (React + Vite) | **Vercel** | `https://<your-project>.vercel.app` |
| Backend API (Express) | **AWS EC2**, in a Docker container behind **Nginx** | `https://lazarus-api.duckdns.org` |
| Database | MongoDB (connection string in `MONGODB_URI`) | not public |

---

## 1. Architecture

```mermaid
flowchart LR
    U[Browser] -->|HTTPS| V[Vercel<br/>static React build]
    U -->|HTTPS :443<br/>/api/*| N[Nginx<br/>TLS termination]
    subgraph EC2["AWS EC2 · Small · 1 vCPU · 2 GB RAM · 25 GB NVMe"]
        N -->|HTTP 127.0.0.1:5000| A[Docker container<br/>lazarus-monitor-api]
    end
    A -->|TLS| M[(MongoDB)]
    A -->|HTTPS| R[Render API<br/>deploys · suspend · resume]
    A -->|HTTP/HTTPS probes| S[Monitored services]
```

How a request flows:

1. The browser loads the frontend from Vercel over HTTPS.
2. The frontend calls the API at `https://lazarus-api.duckdns.org/api/...`. For example, the monitor list is `https://lazarus-api.duckdns.org/api/monitors?page=1&limit=100`.
3. Nginx on the EC2 instance terminates TLS and forwards the request to the container on `127.0.0.1:5000`.
4. Express checks the `Origin` header against its CORS allow-list, then handles the request.

---

## 2. Why the API needs an HTTPS subdomain

The Vercel site is served only over HTTPS. Browsers block an HTTPS page from calling a plain `http://` API ("mixed content"). So calling the EC2 public IP directly (`http://<ec2-ip>:5000`) fails in production.

The fix:

- **DuckDNS** gives a free subdomain, `lazarus-api.duckdns.org`, which points at the EC2 instance's public IP.
- **Let's Encrypt (Certbot)** issues a TLS certificate for that subdomain.
- **Nginx** serves the certificate on port 443 and proxies to the API.

The API port (5000) is bound to `127.0.0.1` only, so the container can be reached only through Nginx.

---

## 3. Frontend on Vercel

| Setting | Value |
|---|---|
| Root directory | `client` |
| Framework preset | Vite |
| Build command | `npm run build` |
| Output directory | `dist` |
| Install command | `npm install` |

**Environment variable** (Project → Settings → Environment Variables):

| Name | Value |
|---|---|
| `VITE_API_BASE_URL` | `https://lazarus-api.duckdns.org` |

Notes:

- Set the base URL **without** `/api` and without a trailing slash. The client adds `/api` itself (`client/src/api/client.js`) and strips trailing slashes (`client/src/config/api.js`).
- Vite bakes `VITE_*` variables into the bundle at build time. After you change the variable, **redeploy** the project.
- The build throws `VITE_API_BASE_URL is missing` if the variable is not set.

**SPA routing.** The app uses client-side routes such as `/monitors/:id`. If a page refresh on a deep link returns 404 on Vercel, add `client/vercel.json`:

```json
{ "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }
```

---

## 4. Backend on AWS EC2

### 4.1 Instance

| Spec | Value |
|---|---|
| Plan | Small |
| vCPU | 1 core |
| Memory | 2 GB |
| Disk | 25 GB NVMe |
| Runtime | Docker + Docker Compose (image: `node:22-alpine`) |
| Reverse proxy | Nginx |
| TLS | Let's Encrypt via Certbot |
| DNS | DuckDNS → `lazarus-api.duckdns.org` |

**Security group / firewall inbound rules:**

| Port | Source | Purpose |
|---|---|---|
| 22 | your IP only | SSH |
| 80 | 0.0.0.0/0 | HTTP → HTTPS redirect and Certbot challenge |
| 443 | 0.0.0.0/0 | HTTPS API |
| 5000 | **closed** | the API listens on 127.0.0.1 only |

### 4.2 Environment (`.env` in the project root on the server)

| Variable | Purpose |
|---|---|
| `MONGODB_URI` | MongoDB connection string |
| `JWT_SECRET` | signs login tokens |
| `JWT_EXPIRES_IN` | token lifetime, e.g. `7d` |
| `ENCRYPTION_KEY` | encrypts stored Render API keys |
| `PORT` | `5000` (also set in `docker-compose.yml`) |
| `FRONTEND_URL` | the production Vercel URL, e.g. `https://<your-project>.vercel.app` |
| `CORS_ORIGINS` | extra allowed origins, comma-separated (e.g. Vercel preview URLs) |
| `PROBE_CHECK_TTL_DAYS` | how long raw probe checks are kept |

`FRONTEND_URL` and `CORS_ORIGINS` together form the CORS allow-list (`src/app.js`). Origins are compared exactly, with trailing slashes ignored. If the Vercel URL is not in the list, the browser blocks every API call. `docker-compose.yml` has a fallback `FRONTEND_URL`, but set the real value in `.env`.

Never commit `.env`. Keep the real values only on the server.

### 4.3 Run the API with Docker Compose

```bash
git clone <repo-url> lazarus && cd lazarus
nano .env
docker compose up -d --build
```

What `docker-compose.yml` does:

- builds the multi-stage image and runs it as the non-root `node` user
- publishes `127.0.0.1:5000:5000`, so the port is reachable only from the instance itself
- restarts the container unless it was stopped on purpose (`restart: unless-stopped`)
- runs a health check every 30 s against `GET /health`

Check it:

```bash
docker compose ps
```

```bash
curl -s http://127.0.0.1:5000/health
```

### 4.4 Nginx reverse proxy

Example site config at `/etc/nginx/sites-available/lazarus-api`:

```nginx
server {
    listen 80;
    server_name lazarus-api.duckdns.org;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name lazarus-api.duckdns.org;

    ssl_certificate     /etc/letsencrypt/live/lazarus-api.duckdns.org/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/lazarus-api.duckdns.org/privkey.pem;

    location / {
        proxy_pass         http://127.0.0.1:5000;
        proxy_http_version 1.1;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Real-IP         $remote_addr;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_read_timeout 60s;
    }
}
```

Enable it:

```bash
sudo ln -s /etc/nginx/sites-available/lazarus-api /etc/nginx/sites-enabled/
```

```bash
sudo nginx -t && sudo systemctl reload nginx
```

Nginx passes CORS headers through from Express unchanged. Do not add `Access-Control-*` headers in Nginx as well, or the browser sees duplicate headers and rejects the response.

### 4.5 DuckDNS and the TLS certificate

1. On duckdns.org, create the `lazarus-api` subdomain and set it to the EC2 public IP. Use an **Elastic IP** so the address survives instance restarts.
2. Issue the certificate:

```bash
sudo certbot --nginx -d lazarus-api.duckdns.org
```

3. Certbot installs a renewal timer. Test it:

```bash
sudo certbot renew --dry-run
```

---

## 5. Releasing a new version

**Frontend.** Push to the branch Vercel watches. Vercel builds and deploys on its own.

**Backend.** On the EC2 instance:

```bash
cd lazarus && git pull
```

```bash
docker compose up -d --build
```

```bash
docker image prune -f
```

The last command frees disk space. With 25 GB of disk, old images fill it up over time.

---

## 6. Verifying production

| Check | Expected |
|---|---|
| `curl -I https://lazarus-api.duckdns.org/health` | `200`, valid certificate |
| `curl -I http://lazarus-api.duckdns.org/health` | `301` to HTTPS |
| `curl -I http://<ec2-ip>:5000/health` | connection refused or times out |
| Open the Vercel site, sign in, open Monitors | list loads; DevTools shows calls to `https://lazarus-api.duckdns.org/api/monitors?page=1&limit=100` with status `200` |
| DevTools → Network → response headers | `Access-Control-Allow-Origin` equals the Vercel URL |

---

## 7. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Browser console: *Mixed Content … blocked* | `VITE_API_BASE_URL` uses `http://` or the raw IP | set it to `https://lazarus-api.duckdns.org` and redeploy on Vercel |
| Browser console: *blocked by CORS policy* | Vercel URL missing from `FRONTEND_URL` / `CORS_ORIGINS` | add the exact origin to `.env`, then `docker compose up -d` |
| Works on the production URL but not on a preview URL | each Vercel preview has its own origin | add the preview origin to `CORS_ORIGINS` |
| `502 Bad Gateway` | container down or unhealthy | `docker compose ps`, `docker compose logs --tail=100 lazarus-api` |
| Certificate expired | renewal timer failed | `sudo certbot renew`, then `sudo systemctl reload nginx` |
| Domain stops resolving after a reboot | public IP changed | attach an Elastic IP and update DuckDNS |
| API URL shows `/api/api/...` | base URL was set with `/api` | remove `/api` from `VITE_API_BASE_URL` |
| Instance slow or killed (OOM) | 2 GB RAM, with builds running on the box | add a 1–2 GB swap file, or build the image elsewhere and pull it |
