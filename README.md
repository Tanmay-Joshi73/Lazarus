<div align="center">

<img src="client/public/logo.svg" alt="Lazarus logo" width="72" />

# Lazarus Monitor

**Monitor. Diagnose. Recover.**

Uptime monitoring that explains *why* a service failed, and can bring it back.

![Node.js](https://img.shields.io/badge/Node.js-22-339933?logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-7%2B-47A248?logo=mongodb&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Vite](https://img.shields.io/badge/Vite-6-646CFF?logo=vite&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white)

[Features](#features) · [Screenshots](#screenshots) · [How it works](#how-it-works) · [Quick start](#quick-start) · [API](#api-overview) · [Architecture](#architecture)

<img src="docs/screenshots/monitors-overview.png" alt="Lazarus Monitor overview: summary cards and an endpoints table with status, latency, strategy and open incidents" width="100%" />

</div>

---

## Why Lazarus?

Most uptime tools tell you a service is **down**. Lazarus also tells you:

- **What broke.** DNS, domain, hosting, SSL, HTTP, network or application.
- **How it is failing.** Persistent, intermittent, recurring or getting worse.
- **What to do next.** Observed facts, the likely cause and recommended actions.
- **Whether it can recover by itself.** It can resume or redeploy Render services with safety guards.

---

## Features

| | Capability | Highlights |
|---|---|---|
| 📡 | **Endpoint monitoring** | HTTP/HTTPS probes, intervals from 10 s to 24 h, expected status codes, full probe history with TTL retention |
| 🧠 | **Failure diagnostics** | Deterministic, rule-based engine (no LLMs) with 7 failure categories and RDAP domain-expiry checks |
| ⏱️ | **Adaptive scheduling** | Exponential backoff (capped at 30 min), honours `Retry-After`, auto-pauses repeatedly failing monitors |
| 📊 | **Analytics** | Avg / Min / Max / **P95 / P99** latency, latency histogram, availability timeline, incident history |
| 🚀 | **Render integration** | List services and deploys; trigger or cancel deploys; suspend or resume services |
| 🩺 | **Controlled auto-healing** | Ownership-verified resume and redeploy, attempt limits, post-recovery health check |
| 🔐 | **Security** | JWT auth, bcrypt, AES-256-GCM key encryption, URL validation and redirect checks, CORS allowlist, log redaction |

---

## Screenshots

### 📊 Monitor analytics

Uptime, failure count, downtime and Min / Avg / P95 / P99 / Max latency for each monitor. Click any uptime bar or latency point to inspect that check. In this example the monitor was auto-paused after repeated identical failures.

<img src="docs/screenshots/monitor-detail.png" alt="Monitor detail page with uptime and latency percentile cards, an uptime bar chart and a latency chart" width="100%" />

### 🧠 Probe diagnostics

Each probe records its status code, response time, failure category, failure code and a confidence level.

<img src="docs/screenshots/probe-inspector.png" alt="Probe Check Details panel showing an HTTP 404 classified as HTTP / NOT_FOUND with HIGH confidence" width="100%" />

### 🚀 Render deploys

See every connected Render service. Suspend or resume it, or open its deploy history.

<img src="docs/screenshots/render-deploys.png" alt="Deploys page listing connected Render services with Live or Suspended status and Suspend, Resume and View Deploys actions" width="100%" />

---

## How it works

### Auto-healing flow

Lazarus does not redeploy blindly. Every recovery passes these checks first:

```mermaid
flowchart TD
    A([Probe fails]) --> B{Auto-healing<br/>enabled?}
    B -- No --> C[Adaptive backoff<br/>or auto-pause]
    B -- Yes --> D{Render ownership<br/>verified?}
    D -- No --> E[⛔ Recovery blocked]
    D -- Yes --> F{Attempts left<br/>in 30-min window?}
    F -- No --> G[⛔ Stop recovering]
    F -- Yes --> H{Service<br/>suspended?}
    H -- Yes --> I[Check resume authorization] --> J[Resume service] --> K
    H -- No --> K[Trigger redeploy]
    K --> L[Verify service health]
    L --> M([✅ Resolve incident])

    classDef ok fill:#0f5132,stroke:#198754,color:#fff;
    classDef stop fill:#58151c,stroke:#dc3545,color:#fff;
    class M ok;
    class E,G stop;
```

| Safeguard | What it does |
|---|---|
| Ownership verification | Only acts on services owned by the connected Render account |
| Resume authorization | Suspended services need explicit approval before they are resumed |
| Attempt limit | At most **3** automatic recoveries in a **30-minute** window |
| Healthy-monitor guard | Never acts on a monitor that is currently healthy |
| Wake-up verification | Confirms the service responds after the deploy |
| Audit trail | Records every manual and automatic deployment |

### Failure categories

`DNS` · `DOMAIN` · `HOSTING` · `SSL` · `HTTP` · `NETWORK` · `APPLICATION`

Each incident gets a diagnostic report with the **observed facts**, the **likely diagnosis**, a **confidence** level and **recommended actions**.

---

## Architecture

<img src="docs/architecture/system-design.svg" alt="Lazarus Monitor system design: client, Nginx, Express API, monitoring engine, recovery and Render, platform services, MongoDB collections and external services" width="100%" />

The flows behind this diagram (login, monitor creation, Render onboarding, the probe loop, the error catalogue, auto-healing and the deploy console) are covered in **[docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md)**.

<details>
<summary><b>Simplified view</b></summary>

```mermaid
flowchart LR
    U((User)) --> FE["⚛️ React dashboard<br/><sub>Vercel</sub>"]
    FE -- HTTPS --> NG["🛡️ Nginx<br/><sub>Civo VPS</sub>"]
    NG --> BE["🟢 Express API<br/><sub>Docker</sub>"]
    BE --> DB[("🍃 MongoDB Atlas")]
    BE --> S["⏱️ Scheduler"]
    S -- probes --> T["🌐 Monitored endpoints"]
    BE -- API key --> R["🚀 Render API"]
```

</details>

| Layer | Stack |
|---|---|
| Frontend | React 19, Vite 6, React Router 7, Recharts, Lucide |
| Backend | Node.js 22, Express 5, Morgan |
| Database | MongoDB 7+ via Mongoose (aggregations, TTL and partial unique indexes) |
| Auth & validation | JWT, bcryptjs, Zod, ipaddr.js |
| Infrastructure | Docker (multi-stage, non-root), Docker Compose, Nginx |
| Hosting | Vercel · Civo VPS · MongoDB Atlas |
| Testing | Node.js built-in test runner (`node:test`) |

<details>
<summary><b>📁 Project structure</b></summary>

```text
Lazarus-v2/
├── server.js                 # Entry point: DB connect, seed, start scheduler
├── src/
│   ├── app.js                # Express app, CORS, logging, routes
│   ├── config/               # Database connection
│   ├── controllers/          # Request handlers
│   ├── middleware/           # JWT auth
│   ├── models/               # Mongoose schemas
│   ├── routes/               # API routes
│   ├── scheduler/            # Monitor probe scheduler
│   ├── services/             # Diagnostics, auto-healing, analytics, Render...
│   ├── utils/                # Encryption, JWT, errors, provider detection
│   └── validators/           # Zod schemas
├── utls/                     # SSRF-safe request validation, response limiter
├── client/                   # React + Vite dashboard
├── tests/                    # node:test suites
├── Dockerfile
└── docker-compose.yml
```

</details>

---

## Quick start

### Prerequisites

- Node.js **20+** (Docker image uses 22)
- MongoDB **7.0+** (needed for `$percentile`)
- *Optional:* a Render API key for integrations and auto-healing

### 1. Clone and install

```bash
git clone https://github.com/Tanmay-Joshi73/Lazarus.git
cd Lazarus
npm install
npm --prefix client install
```

### 2. Configure

```bash
cp .env.example .env
cp client/.env.example client/.env
```

Generate an encryption key:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

| Variable | Required | Description |
|---|:---:|---|
| `MONGODB_URI` | ✅ | MongoDB connection string |
| `JWT_SECRET` | ✅ | Secret used to sign JWTs |
| `ENCRYPTION_KEY` | ✅ | 32-byte hex key that encrypts stored Render API keys |
| `JWT_EXPIRES_IN` | | Token lifetime (default `1d`) |
| `PORT` | | API port (default `5000`) |
| `FRONTEND_URL` | | Allowed frontend origin |
| `CORS_ORIGINS` | | Extra allowed origins, comma-separated |
| `PROBE_CHECK_TTL_DAYS` | | How long probe history is kept (default `30`) |
| `VITE_API_BASE_URL` | ✅ | *(client)* API base URL, e.g. `http://localhost:5000` |

> [!WARNING]
> Never commit `.env` files, API keys or encryption secrets.

### 3. Run

```bash
npm run dev                 # API on http://localhost:5000
npm --prefix client run dev # Dashboard on http://localhost:5173
```

### Or run the API with Docker

```bash
docker compose up -d --build
```

The container binds to `127.0.0.1:5000` (meant to sit behind Nginx) and has a `/health` healthcheck.

---

## API overview

All routes are under `/api`. Every route except `auth/register` and `auth/login` needs `Authorization: Bearer <token>`.

| Resource | Endpoints |
|---|---|
| **Auth** | `POST /auth/register` · `POST /auth/login` · `GET /auth/me` |
| **Monitors** | `GET` `POST /monitors` · `GET` `PATCH` `DELETE /monitors/:id` · `GET /monitors/:id/diagnostics` |
| **Probe checks** | `GET /monitors/:id/probe-checks` · `GET /monitors/:id/probe-checks/latest` |
| **Analytics** | `GET /monitors/:id/analytics/{summary, response-time, latency-distribution, availability, incidents}` |
| **Incidents** | `GET /incidents` · `GET /incidents/:id` · `GET /incidents/:id/diagnostic` |
| **Auto-healing** | `POST /monitors/:id/auto-healing/{evaluate, inspect, heal, verify-ping, authorize-resume}` |
| **Integrations** | `GET` `POST /integrations` · `PATCH` `DELETE /integrations/:id` · `POST /integrations/verify` |
| **Deploys** | `GET /deploys/services` · `GET` `POST /deploys/services/:serviceId` · `POST /deploys/services/:serviceId/{suspend, resume}` · `POST …/:deployId/cancel` |
| **Health** | `GET /health` |

---

## Testing

```bash
npm test
```

There are 14 suites. They cover auth, probes and incidents, the scheduler, failure classification, diagnostics, analytics, Render integration and ownership, deploys, auto-healing decisions, CORS and log redaction.

---

## Known limitations

- The scheduler runs in a single backend process, so it does not scale horizontally yet.
- Probes come from a single region.
- Auto-healing and deploy management support **Render** only, and there is no rollback.
- Domain-expiry data depends on third-party RDAP servers.
- The dashboard polls for updates instead of receiving pushes.

---

## Documentation

- **[docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md)**: the system design diagram, each user flow step by step, and the full error catalogue.
- **[DEPLOYMENT.md](DEPLOYMENT.md)**: production setup. The frontend runs on Vercel and the API on AWS EC2 (Docker behind Nginx, HTTPS through `lazarus-api.duckdns.org`), with environment variables, release steps and troubleshooting.
- **[PROJECT_DOCUMENTATION.md](PROJECT_DOCUMENTATION.md)**: covers the architecture, data model, monitoring pipeline, diagnostics, auto-healing, full API reference, security model, deployment and known gaps.

## Author

**Tanmay Santosh Joshi**, full-stack developer focused on backend engineering and system design.

[![GitHub](https://img.shields.io/badge/GitHub-Tanmay--Joshi73-181717?logo=github)](https://github.com/Tanmay-Joshi73)

---

<p align="center"><sub><b>Lazarus Monitor</b> · <i>Because detecting downtime is only the beginning.</i></sub></p>
