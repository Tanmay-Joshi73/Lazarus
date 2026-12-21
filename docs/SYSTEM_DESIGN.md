# Lazarus Monitor: System Design

> This document covers the end-to-end architecture and the request flows behind every feature.
> For internals (schemas, endpoints, configuration), see [PROJECT_DOCUMENTATION.md](../PROJECT_DOCUMENTATION.md).

![Lazarus Monitor system design](architecture/system-design.svg)

<sub>The diagram source is [`architecture/system-design.eraser`](architecture/system-design.eraser). Paste it into an eraser.io diagram to edit it.</sub>

---

## Contents

1. [Components at a glance](#1-components-at-a-glance)
2. [Flow 1: Sign-up and login](#2-flow-1-sign-up-and-login)
3. [Flow 2: Creating a monitor](#3-flow-2-creating-a-monitor)
4. [Flow 3: Render onboarding and auto-heal setup](#4-flow-3-render-onboarding-and-auto-heal-setup)
5. [Flow 4: The probe loop](#5-flow-4-the-probe-loop)
6. [Error catalogue](#6-error-catalogue)
7. [Flow 5: Incidents, diagnosis and auto-pause](#7-flow-5-incidents-diagnosis-and-auto-pause)
8. [Flow 6: Auto-healing a Render service](#8-flow-6-auto-healing-a-render-service)
9. [Flow 7: The Deploys console](#9-flow-7-the-deploys-console)
10. [Monitor state machine](#10-monitor-state-machine)
11. [Data ownership and storage](#11-data-ownership-and-storage)
12. [Non-functional design](#12-non-functional-design)
13. [Scaling roadmap](#13-scaling-roadmap)

---

## 1. Components at a glance

| Tier | Component | Responsibility |
|---|---|---|
| **Client** (Vercel) | React 19 SPA | Dashboard, monitor analytics, incidents, deploys, integrations |
| | AuthContext | Stores the JWT and adds it to every API call |
| | Status poller | Refreshes the monitor list every 30 s for the attention pill |
| **Edge** (Civo VPS) | Nginx | Terminates TLS and proxies to `127.0.0.1:5000` |
| **API** (Docker) | Express 5 | CORS → Morgan (redacted) → JSON → JWT auth → Zod → controllers |
| **Monitoring engine** | Scheduler | One timer per active monitor, with an in-flight guard |
| | Probe engine | HTTP request: 10 s budget, ≤3 checked redirects, 8 KB body snippet |
| | Failure classifier | Maps a failure to 1 of 7 categories and a specific code |
| | Adaptive scheduler | Backoff, `Retry-After`, auto-pause |
| | Incident service | Opens and resolves downtime windows |
| | Diagnostic engine | Rule-based facts, diagnosis and recommended actions |
| **Recovery and Render** | Provider detector | Is the URL `*.onrender.com`? |
| | Ownership verifier | Does the user's key own the service behind this URL? |
| | Encryption | AES-256-GCM for Render API keys |
| | Auto-healing engine | Resume and redeploy within attempt limits |
| | Deploy service + Render client | Calls the Render REST API |
| **Data** | MongoDB Atlas | 8 collections (see [§11](#11-data-ownership-and-storage)) |
| **External** | Monitored endpoints, Render API, rdap.org | Probe targets, recovery actions, domain-expiry checks |

---

## 2. Flow 1: Sign-up and login

Users sign in with **email and password**. The credentials are stored in the `users` collection.

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant UI as React SPA
    participant API as /api/auth
    participant AS as auth.service
    participant DB as users

    U->>UI: email + password
    UI->>API: POST /login
    API->>API: Zod (valid email, password present)
    API->>AS: login()
    AS->>DB: findOne({email}).select("+password")
    DB-->>AS: user (bcrypt hash)
    AS->>AS: bcrypt.compare()
    AS-->>API: JWT signed with JWT_SECRET (exp JWT_EXPIRES_IN, default 1d)
    API-->>UI: { token, user }
    UI->>UI: localStorage.setItem(token)
    Note over UI,API: Every later request sends the Bearer token.<br/>authMiddleware verifies it and loads req.user.
```

- **Register** hashes the password with bcrypt (12 rounds) in a pre-save hook. Email is unique.
- `toJSON` strips the password hash, so it never leaves the server.

---

## 3. Flow 2: Creating a monitor

The user enters the **name, URL, HTTP method, interval, timeout and expected status codes**. Optionally, they can also set up auto-healing.

```mermaid
flowchart TD
    A[User submits monitor form] --> Z{Zod schema}
    Z -- invalid --> E1[400 VALIDATION_ERROR]
    Z -- ok --> G{URL guard}
    G -- "not http/https" --> E2[400 INVALID_PROTOCOL]
    G -- "user:pass@ in URL" --> E3[400 URL_CREDENTIALS_NOT_ALLOWED]
    G -- "localhost / *.local / *.internal" --> E4[400 BLOCKED_HOSTNAME]
    G -- ok --> R{Auto-healing or<br/>Render fields set?}
    R -- No --> S[Save monitor]
    R -- Yes --> O[Render ownership check<br/>see Flow 3]
    O -- fail --> E5[403 / 400 ownership error]
    O -- ok --> S
    S --> P[Run first probe immediately]
    P --> SC[Register with scheduler]
```

| Field | Rule |
|---|---|
| `name` | 1–120 characters |
| `url` | http/https, no embedded credentials, no local hostnames |
| `method` | `GET HEAD POST PUT PATCH DELETE OPTIONS` (default `GET`) |
| `interval` | 10–86 400 s (default 60) |
| `timeout` | 1 000–60 000 ms (default 10 000) |
| `expectedStatusCodes` | Non-empty list, each 100–599 (default `[200]`) |
| `autoPauseThreshold` | 1–100 (default 6) |
| `autoHealingStatusCodes` | The HTTP codes that are allowed to trigger recovery |

---

## 4. Flow 3: Render onboarding and auto-heal setup

Auto-healing is only offered when the URL is a Render service **that the user can prove they own**. The steps are:

1. **Connect a key.** The user adds their Render API key on the Integrations page. Lazarus checks it against Render's `GET /v1/owners`, encrypts it with AES-256-GCM and stores it in `integrationkeys`. From then on only `last4` is ever shown.
2. **Detect the provider.** The hostname must be exactly `onrender.com` or end in `.onrender.com`. No network call is made at this step.
3. **Verify ownership.** Lazarus decrypts the key, lists every Render service it can access, and looks for one whose `serviceDetails.url` hostname equals the monitor's hostname. If none matches, **auto-healing cannot be enabled**.
4. **Check suspension.** Before auto-heal is allowed, Lazarus retrieves the service. If it is **suspended**, the user must authorize a resume. Lazarus then resumes it and polls Render until the service is active, before turning auto-heal on.

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant UI as Monitor modal
    participant API as /api/monitors
    participant OWN as renderOwnership.service
    participant ENC as encryption.utils
    participant DB as integrationkeys
    participant R as Render API

    U->>UI: Paste *.onrender.com URL, enable auto-heal
    UI->>API: POST /detect-provider
    API-->>UI: { isRender: true, hostname }
    UI->>API: POST /validate-render-service
    API->>OWN: validateRenderServiceOwnership()
    OWN->>DB: user's Render key (+encryptedKey, iv, authTag)
    OWN->>ENC: decryptSecret()
    OWN->>R: GET /services (all pages)
    R-->>OWN: services[]
    OWN->>OWN: match serviceDetails.url hostname
    alt no key / invalid key / no match
        OWN-->>UI: RENDER_KEY_NOT_CONNECTED · RENDER_KEY_INVALID · SERVICE_NOT_ACCESSIBLE
        Note over UI: Auto-heal toggle stays disabled
    else owned
        OWN-->>UI: { isAuthorized, renderServiceId }
        UI->>API: POST /authorize-render-resume
        API->>R: GET /services/:id
        alt suspended
            API->>R: POST /services/:id/resume
            loop every 2 s, up to 15 times
                API->>R: GET /services/:id
            end
        end
        API-->>UI: authorized (kept server-side for 15 min)
        UI->>API: POST /monitors { autoHealingEnabled, renderServiceId, integrationKeyId }
        API->>API: ownership re-checked · renderResumeAuthorized = true
    end
```

---

## 5. Flow 4: The probe loop

Once a monitor exists, the scheduler probes it on its interval. Each run records the **status code, latency and outcome**, updates counters, and stores one `ProbeCheck`.

```mermaid
sequenceDiagram
    autonumber
    participant S as Scheduler
    participant M as monitor.service
    participant P as Probe engine
    participant T as Target URL
    participant C as Classifier
    participant RD as rdap.org
    participant A as Adaptive
    participant DB as MongoDB

    S->>M: executeProbeForMonitor(monitor)
    M->>P: probeUrl(url)
    P->>T: HTTP request (manual redirects, each hop re-validated)
    T-->>P: status + headers (+ ≤8 KB body on error)
    P-->>M: { outcome, status, responseTime, snippet }
    alt status ∈ expectedStatusCodes
        M->>A: success → reset failures, NORMAL interval
    else failure
        M->>C: classifyFailure()
        opt DNS ENOTFOUND
            C->>RD: is the domain expired? (cached 6 h)
        end
        C-->>M: { category, code, severity, confidence }
        M->>A: repeat-window check + backoff
    end
    M->>DB: update Monitor · insert ProbeCheck · open/resolve Incident (one transaction when supported)
    M->>DB: upsert IncidentDiagnostic (new incident or milestone)
    M->>S: reschedule (nextCheckAt) or unschedule (paused)
```

**What is measured and where it ends up**

| Metric | Where |
|---|---|
| HTTP status code, response time, outcome | `probechecks` (one per probe) |
| Last status, last latency, consecutive failures | `monitors` (current state) |
| Avg / Min / Max / P95 / P99, uptime %, latency histogram | Computed on demand by the analytics pipelines |
| Downtime windows and their durations | `incidents` |

---

## 6. Error catalogue

There are **29 issue codes in 7 categories**, seeded into `issuedefinitions` when the server starts.

- **Repeat** is how many times the same code must occur within **15 minutes** before the monitor auto-pauses.
- **First action** is the first recommendation from the diagnostic engine.

### DNS

| Code | Detected when | Severity | Repeat | First action |
|---|---|:---:|:---:|---|
| `DNS_NOT_FOUND` | `ENOTFOUND`, and RDAP does not report the domain as expired | HIGH | 3 | Check A/AAAA/CNAME records |
| `DNS_SERVFAIL` | `ESERVFAIL` | HIGH | 3 | Check nameservers and DNSSEC |
| `DNS_MISCONFIGURED` | Other DNS resolution errors | HIGH | 3 | Check zone records and delegation |
| `DNS_TIMEOUT` | `EAI_AGAIN` (temporary resolver failure) | MEDIUM | 3 | Check DNS provider status |

### Domain

| Code | Detected when | Severity | Repeat | First action |
|---|---|:---:|:---:|---|
| `DOMAIN_EXPIRED` | RDAP confirms expiry, or ≥2 "expired" body signals | CRITICAL | 2 | Renew at the registrar |
| `DOMAIN_SUSPENDED` | RDAP status contains `hold` or `pending delete` | CRITICAL | 2 | Contact the registrar |
| `DOMAIN_PARKED` | ≥2 parking-page signals (or 1 + hosting header) | HIGH | 2 | Point DNS at the real host |

### Hosting and payment

| Code | Detected when | Severity | Repeat | First action |
|---|---|:---:|:---:|---|
| `PAYMENT_REQUIRED` | HTTP **402**, or ≥2 billing signals on 403/410/503/509 | HIGH | 2 | Check billing with the host |
| `HOSTING_SUSPENDED` | ≥2 suspension signals (or 1 + hosting header) | CRITICAL | 2 | Check the hosting dashboard |
| `ACCOUNT_SUSPENDED` | *Defined in the catalogue; not emitted yet* | CRITICAL | 2 | Check the account and billing |
| `HOST_UNREACHABLE` | Host or redirect target unreachable | HIGH | 3 | Check host routing |

### SSL/TLS

| Code | Detected when | Severity | Repeat | First action |
|---|---|:---:|:---:|---|
| `SSL_EXPIRED` | Certificate has expired | CRITICAL | 2 | Renew the certificate; check ACME/Certbot |
| `SSL_HOSTNAME_MISMATCH` | Certificate CN/SAN doesn't match the host | HIGH | 3 | Fix the SAN or SNI configuration |
| `SSL_UNTRUSTED` | Self-signed or unknown CA | HIGH | 3 | Use a trusted CA and serve the full chain |
| `SSL_INVALID` | Other handshake failures | HIGH | 3 | Check TLS versions and ciphers |

### HTTP

| Code | Detected when | Severity | Repeat | First action |
|---|---|:---:|:---:|---|
| `UNAUTHORIZED` | **401** | MEDIUM | 3 | Use a public health endpoint |
| `FORBIDDEN` | **403** with no hosting signals | MEDIUM | 3 | Check WAF and allowlist rules |
| `NOT_FOUND` | **404** | MEDIUM | 3 | Check the URL path or recent deploys |
| `RATE_LIMITED` | **429** (respects `Retry-After`) | LOW | 3 | Increase the interval |
| `SERVICE_UNAVAILABLE` | **503** | HIGH | 3 | Check load and maintenance mode |
| `SERVER_ERROR` | Other **5xx** | HIGH | 3 | Check the application logs |
| `UNEXPECTED_STATUS` | Any other status not in the expected list | MEDIUM | 3 | Check the expected codes |

The classifier also emits `BAD_GATEWAY` for **502** and `GATEWAY_TIMEOUT` for **504**. Both have their own recommendations but no `IssueDefinition` entry, so they fall back to the defaults (15-minute window, repeat 3).

### Network

| Code | Detected when | Severity | Repeat | First action |
|---|---|:---:|:---:|---|
| `TIMEOUT` | No response within 10 s | MEDIUM | 3 | Check that the origin is running |
| `CONNECTION_REFUSED` | `ECONNREFUSED` | HIGH | 3 | Check that the process is listening |
| `CONNECTION_RESET` | `ECONNRESET` | HIGH | 3 | Check load balancer and keep-alive settings |
| `NETWORK_UNREACHABLE` | `ENETUNREACH` / `EHOSTUNREACH` | HIGH | 3 | Check routing |

### Application

| Code | Detected when | Severity | Repeat | First action |
|---|---|:---:|:---:|---|
| `APPLICATION_ERROR` | Fallback when no other rule matches | LOW | 3 | Check the monitor configuration |
| `INVALID_RESPONSE` | Redirect limit exceeded or invalid redirect | MEDIUM | 3 | Check the redirect chain |
| `UNEXPECTED_CONTENT` | *Defined in the catalogue; not emitted yet* | MEDIUM | 3 | Check the response body |

> Body-text signals (payment, suspended, parked) only count when they are backed by a **second signal** or a hosting-provider `Server` header. This keeps an ordinary page that happens to mention "payment" from being misclassified.

---

## 7. Flow 5: Incidents, diagnosis and auto-pause

```mermaid
flowchart TD
    F[Failed probe] --> OPEN{Open incident<br/>for monitor?}
    OPEN -- No --> NEW["Create Incident OPEN<br/>(partial unique index: one per monitor)"]
    OPEN -- Yes --> KEEP[Attach evidence to open incident]
    NEW --> DX[Diagnostic engine]
    KEEP --> MS{Evidence milestone?}
    MS -- Yes --> DX
    DX --> REP["IncidentDiagnostic<br/>facts · diagnosis · confidence<br/>patterns · recommended actions"]
    F --> WIN{"Same code ≥ repeat count in 15 min<br/>OR consecutive ≥ autoPauseThreshold?"}
    WIN -- Yes, auto-heal not configured --> PAUSE["Auto-pause<br/>NEEDS_ATTENTION · MANUAL · unscheduled"]
    WIN -- Yes, auto-heal configured --> HEAL[Keep probing → Flow 6]
    WIN -- No --> BO["Backoff: interval × 2ⁿ (≤30 min)<br/>or Retry-After"]
    UP[Successful probe] --> RES["Resolve incident<br/>duration = resolvedAt − startedAt"]
```

**Patterns the diagnostic engine detects**

| Pattern | Meaning |
|---|---|
| `PERSISTENT_FAILURE` | Fails on every check |
| `INTERMITTENT_FAILURE` | Alternates between up and down |
| `RECURRING_FAILURE` | The same issue keeps returning across incidents |
| `PROGRESSIVE_DEGRADATION` | Latency keeps climbing over time |
| `PERFORMANCE_DEGRADATION` | Recent latency is far above the baseline, or there is a sudden spike |
| `INSUFFICIENT_EVIDENCE` | Too little data to say; the engine does not guess |

The UI shows these reports as **"What should I do?"**, **"What happened"** and **"Why we think so"**.

---

## 8. Flow 6: Auto-healing a Render service

The engine **never redeploys blindly**. Each step below has to pass before the next one runs.

```mermaid
flowchart TD
    A([Probe DOWN with HTTP status]) --> B{autoHealingEnabled<br/>+ renderServiceId?}
    B -- No --> X1[Normal incident handling]
    B -- Yes --> C{Status ∈ autoHealingStatusCodes?}
    C -- No --> X1
    C -- Yes --> D{"≥3 of last 5 incidents match<br/>OR ≥3 consecutive matching probes?"}
    D -- No --> X2[Wait for more evidence]
    D -- Yes --> E{Recovery already<br/>in progress?}
    E -- Yes --> X3[Skip]
    E -- No --> F{"Attempt slot free?<br/>max 3 per 30-min window"}
    F -- No --> X4[Blocked until cooldown ends]
    F -- Yes --> G[Reserve slot atomically ·<br/>create Deployment PENDING]
    G --> H[Decrypt key · re-verify ownership]
    H --> I{Service suspended?}
    I -- Yes, no resume authorization --> X5["WAITING_CONFIRMATION<br/>slot refunded if declined"]
    I -- Yes, authorized --> J[RESUMING → poll until active]
    I -- No --> K
    J --> K[DEPLOYING · POST /deploys]
    K --> L[VERIFYING · wake-up ping]
    L -- UP --> M([COMPLETED · resolve incident ·<br/>re-activate monitor · resume probing])
    L -- DOWN --> N([FAILED + reason])
```

**How the attempt limit works** (`reserveAutoHealingAttempt`, one atomic MongoDB update per case)

| State | Effect |
|---|---|
| Cooldown expired | Counter resets to 1 |
| Attempt 1 or 2 | Counter increments |
| Attempt 3 | Counter becomes 3 and `nextCountdownAt = now + 30 min` |
| Cooldown active | Request rejected |

Every attempt is written to `deployments`. Each record holds the type (`AUTO_HEALING` / `MANUAL`), trigger status code, service status before and after, resume status, attempt number, result and failure reason.

After a successful redeploy, probing **starts again**, and latency, averages and uptime continue to accumulate as before.

---

## 9. Flow 7: The Deploys console

Using the user's own Render key, the **Deploys** page lists every service that key can reach. From there the user can manage those services directly.

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant UI as Deploys pages
    participant API as /api/deploys
    participant DS as deploy.service
    participant R as Render API

    U->>UI: Open /deploys
    UI->>API: GET /services
    API->>DS: decrypt user's key
    DS->>R: GET /v1/services
    R-->>UI: services (Live / Suspended, type, URL)
    U->>UI: View Deploys
    UI->>API: GET /services/:id
    DS->>R: GET /v1/services/:id/deploys
    R-->>UI: deploys with commit SHA + message
    alt Redeploy a specific commit
        U->>UI: pick deploy → "Trigger this commit"
        UI->>API: POST /services/:id { commitId | imageUrl }
    else Fresh redeploy
        UI->>API: POST /services/:id { clearCache? }
    else Cancel
        UI->>API: POST /services/:id/:deployId/cancel
    else Suspend / Resume
        UI->>API: POST /services/:id/suspend | resume
    end
    API->>R: matching Render call
    R-->>UI: updated state
```

| Action | Endpoint | Render call |
|---|---|---|
| List services | `GET /api/deploys/services` | `GET /v1/services` |
| Service info | `GET /api/deploys/services/:id/info` | `GET /v1/services/:id` |
| Deploy history (commits) | `GET /api/deploys/services/:id` | `GET /v1/services/:id/deploys` |
| Deploy details | `GET /api/deploys/services/:id/:deployId` | `GET /v1/services/:id/deploys/:deployId` |
| Trigger (commit, image, clear cache) | `POST /api/deploys/services/:id` | `POST /v1/services/:id/deploys` |
| Cancel | `POST …/:deployId/cancel` | `POST /v1/services/:id/deploys/:deployId/cancel` |
| Suspend / Resume | `POST …/suspend` · `POST …/resume` | `POST /v1/services/:id/suspend` · `/resume` |

---

## 10. Monitor state machine

```mermaid
stateDiagram-v2
    [*] --> PENDING: created
    PENDING --> UP: first probe ok
    PENDING --> DOWN: first probe fails
    UP --> DOWN: probe fails (incident opens)
    DOWN --> UP: probe ok (incident resolves)
    DOWN --> DOWN: backoff ×2ⁿ / Retry-After
    DOWN --> NEEDS_ATTENTION: repeated identical failure (auto-pause)
    NEEDS_ATTENTION --> UP: Resume → isActive · rescheduled · probe ok
    NEEDS_ATTENTION --> DOWN: Resume → probe still failing
    DOWN --> UP: auto-heal succeeded + verify ping
```

> `DEGRADED` is defined in the `Monitor` schema but never set at the moment. Latency degradation is reported through the diagnostic engine (`PERFORMANCE_DEGRADATION`), not through the monitor's status.

---

## 11. Data ownership and storage

| Collection | Written by | Read by | Retention |
|---|---|---|---|
| `users` | Auth service | Auth middleware | Permanent |
| `monitors` | Monitor service, probe pipeline, auto-healing | Everything | Until deleted |
| `probechecks` | Probe pipeline | Analytics, diagnostics | **TTL**: `PROBE_CHECK_TTL_DAYS` (30) |
| `incidents` | Incident service | UI, analytics, auto-heal eligibility | Deleted with the monitor |
| `incidentdiagnostics` | Diagnostic engine | UI | Deleted with the monitor |
| `issuedefinitions` | Seeded at boot | Classifier, auto-pause | Static |
| `integrationkeys` | Integration service | Ownership, deploys, healing | Until removed |
| `deployments` | Auto-healing engine | UI audit | Permanent |

Every query is **scoped by `userId`**, directly or through monitor ownership, so one user can never read another's data.

---

## 12. Non-functional design

| Concern | How it is handled |
|---|---|
| **Consistency** | Transactions when MongoDB supports them; otherwise atomic single-document updates plus unique indexes (one open incident per monitor, atomic attempt reservation) |
| **Overlap safety** | The scheduler's in-flight set means a monitor never has two probes running at once |
| **Politeness** | Exponential backoff, `Retry-After`, and auto-pause so failing endpoints are not hammered |
| **Bounded work** | 10 s probe budget, ≤3 redirects, 8 KB snippets, ≤500 analytics buckets, ≤300 availability points |
| **Secrets** | AES-256-GCM at rest; keys never logged; only `last4` exposed; log lines have secrets redacted |
| **Blast radius** | Ownership is re-checked before every Render action; at most 3 automatic deploys per 30 min |
| **Observability** | Morgan access logs, deployment audit trail, per-probe history |
| **Availability** | Docker `restart: unless-stopped` and a `/health` healthcheck; graceful shutdown on SIGTERM |

---

## 13. Scaling roadmap

| Limitation today | Next step |
|---|---|
| Scheduler runs in-process, so there can only be one API replica | Move to a job queue (BullMQ/Redis or Agenda) with leader election, and run probes in separate workers |
| Single probe region | Regional probe workers; require a quorum of regions before declaring DOWN |
| Dashboard polls every 30 s | Push updates over SSE or WebSockets |
| Render is the only recovery provider | Add a provider interface for Railway, Fly.io, Kubernetes, etc. |
| No rollback | Redeploy the last successful `commitId` from `deployments` |
| Setup authorizations are held in process memory | Store them in Redis or MongoDB with a TTL |
| SSRF guard only checks hostnames | Resolve DNS and block private, loopback and link-local IPs with `ipaddr.js` |
