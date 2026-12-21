# Lazarus Monitor: Technical Documentation

> This document describes how Lazarus Monitor works internally: its architecture, data model, monitoring pipeline, diagnostics, auto-healing, API, frontend, security, deployment and testing.
> For a quick overview and setup steps, see the [README](README.md). For the system design diagram and step-by-step flows, see [docs/SYSTEM_DESIGN.md](docs/SYSTEM_DESIGN.md).

---

## Table of contents

1. [System overview](#1-system-overview)
2. [Architecture](#2-architecture)
3. [Repository layout](#3-repository-layout)
4. [Data model](#4-data-model)
5. [Monitoring pipeline](#5-monitoring-pipeline)
6. [Failure classification](#6-failure-classification)
7. [Adaptive scheduling and auto-pause](#7-adaptive-scheduling-and-auto-pause)
8. [Incidents and the diagnostic engine](#8-incidents-and-the-diagnostic-engine)
9. [Analytics](#9-analytics)
10. [Render integration](#10-render-integration)
11. [Auto-healing](#11-auto-healing)
12. [REST API reference](#12-rest-api-reference)
13. [Frontend](#13-frontend)
14. [Security model](#14-security-model)
15. [Configuration](#15-configuration)
16. [Deployment](#16-deployment)
17. [Testing](#17-testing)
18. [Known limitations and security gaps](#18-known-limitations-and-security-gaps)

---

## 1. System overview

Lazarus Monitor is a full-stack MERN application. It:

- **probes** HTTP/HTTPS endpoints on a schedule,
- **records** every probe as an immutable history entry,
- **classifies** each failure into a category and a specific issue code,
- **adapts** how often it checks a failing endpoint,
- **diagnoses** incidents with deterministic rules (no LLM or external AI),
- **reports** latency percentiles, availability and incident analytics,
- **manages** Render services (deploys, suspend and resume) using the user's API key,
- **recovers** Render services automatically, with ownership checks and attempt limits.

| Concern | Choice |
|---|---|
| Runtime | Node.js 22 (CommonJS) |
| HTTP framework | Express 5 |
| Database | MongoDB 7+ with Mongoose 9 |
| Validation | Zod 4 |
| Auth | JSON Web Tokens and bcryptjs |
| Secrets at rest | AES-256-GCM (`node:crypto`) |
| Logging | Morgan (`dev` locally, `combined` in production) |
| Frontend | React 19, Vite 6, React Router 7, Recharts 3, Lucide icons |
| Tests | Node.js built-in runner (`node:test`) |
| Deployment | Docker, Docker Compose, Nginx, Civo VPS, Vercel, MongoDB Atlas |

---

## 2. Architecture

```mermaid
flowchart LR
    subgraph Client["Browser"]
        UI["React SPA<br/>(Vercel)"]
    end

    subgraph VPS["Civo VPS"]
        NG["Nginx<br/>TLS + reverse proxy"]
        subgraph Container["Docker container"]
            API["Express API<br/>src/app.js"]
            SCH["Scheduler<br/>monitor.scheduler.js"]
            PIPE["Probe pipeline<br/>monitor.service.js"]
            AH["Auto-healing<br/>autoHealing.service.js"]
        end
    end

    DB[("MongoDB Atlas")]
    EXT["Monitored endpoints"]
    RENDER["Render API<br/>api.render.com/v1"]
    RDAP["rdap.org"]

    UI -- "HTTPS + JWT" --> NG --> API
    API --> DB
    SCH --> PIPE
    PIPE -- "HTTP probe" --> EXT
    PIPE -- "domain expiry" --> RDAP
    PIPE --> DB
    PIPE --> AH
    AH -- "decrypted API key" --> RENDER
    API -- "deploy management" --> RENDER
```

### Startup sequence (`server.js`)

1. Load `.env` with `dotenv`.
2. Connect to MongoDB (`src/config/database.js`). Detect whether transactions are supported (replica set or `mongos`).
3. Seed the 29 `IssueDefinition` records (`seedIssueDefinitions()`).
4. Start the HTTP server on `0.0.0.0:$PORT`.
5. Start the scheduler, which loads all `isActive: true` monitors and sets up a timer for each.
6. On `SIGINT` or `SIGTERM`: stop the scheduler, close the HTTP server, disconnect from MongoDB, then exit.

### Request pipeline (`src/app.js`)

`CORS` → `Morgan` (sensitive query params redacted) → `express.json()` → routes → 404 handler → global error handler (malformed JSON returns `400 INVALID_JSON`; anything else returns `500 INTERNAL_ERROR`).

---

## 3. Repository layout

```text
Lazarus-v2/
├── server.js                    # Process entry: DB, seed, HTTP, scheduler, shutdown
├── src/
│   ├── app.js                   # Express app: CORS, logging, routes, error handling
│   ├── config/database.js       # Mongo connection + transaction capability detection
│   ├── controllers/             # Thin HTTP handlers (auth, monitor, incident, deploy, ...)
│   ├── middleware/auth.middleware.js
│   ├── models/                  # 8 Mongoose models (see §4)
│   ├── routes/                  # Routers mounted under /api
│   ├── scheduler/monitor.scheduler.js
│   ├── services/                # Business logic (probe pipeline, diagnostics, healing, ...)
│   ├── utils/                   # encryption, jwt, password, errors, provider detection
│   └── validators/              # Zod schemas for auth, monitors, integrations
├── service/                     # Probe engine (redirect-aware, bounded body reads)
│   ├── monitor.service.js       #   probeUrl(): used by the pipeline and auto-healing
│   └── probe.service.js         #   minimal probe used by the legacy /api/ping route
├── routes/, controllers/        # Legacy v1 probe endpoints (/api/ping, /api/monitor)
├── utls/                        # URL validation (SSRF guard), response size limiter
├── client/                      # React + Vite SPA
├── tests/                       # 14 node:test suites
├── docs/screenshots/            # README images
├── Dockerfile                   # Multi-stage, non-root Node 22 Alpine image
└── docker-compose.yml           # API service with /health healthcheck
```

---

## 4. Data model

```mermaid
erDiagram
    USER ||--o{ MONITOR : owns
    USER ||--o{ INTEGRATION_KEY : owns
    USER ||--o{ DEPLOYMENT : triggers
    MONITOR ||--o{ PROBE_CHECK : records
    MONITOR ||--o{ INCIDENT : has
    MONITOR }o--o| INTEGRATION_KEY : "heals with"
    INCIDENT ||--o| INCIDENT_DIAGNOSTIC : "analysed by"
    INCIDENT ||--o{ DEPLOYMENT : "recovered by"
    ISSUE_DEFINITION ||..o{ PROBE_CHECK : "classifies (by code)"
```

### 4.1 `User`: `src/models/user.model.js`

| Field | Notes |
|---|---|
| `name`, `email` | Email is lowercased, trimmed, regex-validated and has a **unique** index |
| `password` | Hashed with bcrypt (12 rounds) in a pre-save hook; `select: false` |

`toJSON` and `toObject` remove `password` and `__v`.

### 4.2 `Monitor`: `src/models/monitor.model.js`

| Group | Fields |
|---|---|
| **Configuration** | `userId`, `name` (≤120), `url`, `method` (`GET HEAD POST PUT PATCH DELETE OPTIONS`), `interval` (10–86400 s, default 60), `timeout` (1000–60000 ms, default 10000), `expectedStatusCodes` (default `[200]`), `isActive` |
| **Current state** | `currentStatus` (`UP DOWN DEGRADED NEEDS_ATTENTION PENDING`), `lastCheckedAt`, `lastResponseTime`, `currentFailure{Code,Category,Message,Severity,Confidence}`, `consecutiveFailures`, `nextCheckAt`, `retryStrategy` (`NORMAL BACKOFF MANUAL`) |
| **Auto-pause** | `autoPauseEnabled` (default `true`), `autoPauseThreshold` (1–100, default 6) |
| **Auto-healing** | `autoHealingEnabled`, `autoHealingStatusCodes`, `renderServiceId`, `integrationKeyId`, `renderResumeAuthorized`, `renderServiceStatus`, `renderServiceVerifiedAt`, `autoHealingAttemptCount`, `lastAutoHealingAt`, `nextCountdownAt` |

Indexes: `{userId, isActive}`, `{userId, createdAt: -1}`.

History is **not** embedded in the monitor. It lives in `ProbeCheck` and `Incident`.

### 4.3 `ProbeCheck`: `src/models/probeCheck.model.js`

An append-only record of every probe.

Fields: `monitorId`, `status` (`UP DOWN`), `responseTime`, `httpStatusCode`, `errorType`, `errorMessage`, `failureCategory`, `failureCode`, `failureMessage`, `severity`, `confidence`, `retryRecommended`, `checkedAt`.

Indexes: `{monitorId}`, `{monitorId, checkedAt: -1}`, `{status, checkedAt: -1}`, and a **TTL** index on `checkedAt` set by `PROBE_CHECK_TTL_DAYS` (default 30; `0` turns the TTL off).

### 4.4 `Incident`: `src/models/incident.model.js`

One continuous period of downtime. An incident opens when a monitor goes from `UP`/`PENDING` to `DOWN`, and resolves when it goes from `DOWN` back to `UP`.

Fields: `monitorId`, `status` (`OPEN RESOLVED`), `cause`, `failureCategory`, `failureCode`, `startedAt`, `resolvedAt`, `duration` (ms).

A **partial unique index** on `{monitorId}` where `status: "OPEN"` guarantees at most one open incident per monitor, even when probes run concurrently.

### 4.5 `IncidentDiagnostic`: `src/models/incidentDiagnostic.model.js`

One rule-based report per incident (`incidentId` is unique).

Fields: `category`, `code`, `severity`, `confidence` (0–1), `title`, `description`, `observedFacts`, `likelyDiagnosis`, `unknowns`, `evidence`, `patterns`, `recommendations`, `similarPastIncidentsCount`, `incidentStartedAt`, `detectedAt`, `lastAnalyzedAt`.

### 4.6 `IssueDefinition`: `src/models/issueDefinition.model.js`

A catalogue of 29 issue codes, seeded at startup. Each one defines `category`, `name`, `description`, `defaultSeverity`, `autoStopEnabled`, `autoStopWindowMinutes` (15) and `minRepeatCountInWindow`.

`minRepeatCountInWindow` is **2** for DOMAIN, HOSTING and `SSL_EXPIRED`, and **3** for everything else.

### 4.7 `IntegrationKey`: `src/models/integrationKey.model.js`

A Render API key, stored encrypted.

| Field | Notes |
|---|---|
| `label`, `provider` (`render`) | |
| `encryptedKey`, `iv`, `authTag` | AES-256-GCM output; `select: false` and removed by `toJSON` and `toObject` |
| `last4` | The only part of the key that is ever returned |
| `status` | `UNCHECKED VALID INVALID` |
| `ownerId`, `lastUsedAt` | Render owner ID found during verification |

### 4.8 `Deployment`: `src/models/deployment.model.js`

The audit trail for every manual and automatic Render recovery.

| Field | Values |
|---|---|
| `deploymentType` | `AUTO_HEALING` · `MANUAL` |
| `status` | `PENDING → RESUMING → DEPLOYING → VERIFYING → COMPLETED`, or `FAILED` / `CANCELLED` |
| `resumeStatus` | `NOT_REQUIRED` · `WAITING_CONFIRMATION` · `RESUMING` · `ACTIVE` · `FAILED` |
| `result` | `PENDING` · `SUCCESS` · `FAILED` · `CANCELLED` |
| Context | `monitorId`, `incidentId`, `userId`, `renderServiceId`, `renderDeploymentId`, `triggerStatusCode`, `serviceStatusBefore/After`, `attemptNumber`, `failureReason`, `startedAt`, `completedAt` |

---

## 5. Monitoring pipeline

### 5.1 Scheduler: `src/scheduler/monitor.scheduler.js`

- Keeps one timer per active monitor in an in-memory `Map`.
- Uses `nextCheckAt` when it is set, so backoff takes effect.
- Keeps an **in-flight set**, so a slow probe never overlaps the next one for the same monitor.
- Before each run, re-reads the monitor and unschedules it if it was paused or deleted.
- Exposes `scheduleMonitor`, `rescheduleMonitor`, `unscheduleMonitor`, `startScheduler`, `stopScheduler`.

### 5.2 Probe engine: `service/monitor.service.js` → `probeUrl()`

| Behaviour | Value |
|---|---|
| Timeout | 10 s for the whole redirect chain (`AbortSignal.timeout`) |
| Redirects | Followed manually (`redirect: "manual"`), at most **3**, and each hop is re-validated against the SSRF guard |
| Body | Only read for non-2xx text responses, capped at **8 KB** (used for classification) |
| Outcomes | `ok`, `wrong_status`, `timeout`, `dns_error`, `refused`, `blocked_redirect`, `invalid_redirect`, `redirect_limit_exceeded`, ... |

### 5.3 Probe execution: `src/services/monitor.service.js` → `executeProbeForMonitor()`

```mermaid
sequenceDiagram
    participant S as Scheduler
    participant P as executeProbeForMonitor
    participant E as probeUrl
    participant C as Classifier
    participant A as Adaptive
    participant DB as MongoDB
    participant H as Auto-healing

    S->>P: run(monitor)
    P->>E: probe URL
    E-->>P: status, latency, headers, snippet
    alt status not in expectedStatusCodes
        P->>C: classifyFailure()
        P->>A: checkRepeatedIssueInWindow()
    end
    P->>A: computeAdaptiveSchedule()
    P->>DB: (transaction if available) update Monitor,<br/>insert ProbeCheck, open/resolve Incident
    P->>DB: analyzeAndSaveIncidentDiagnostic() on new incident / milestone
    P->>S: reschedule or unschedule
    opt DOWN + auto-healing configured
        P->>H: executeAutoHealing()
    end
```

- A probe is **UP** only when the response status is in `expectedStatusCodes`.
- Writes go through `runWithOptionalTransaction()`, which uses a transaction on replica sets and atomic single-document operations plus unique indexes on a standalone `mongod`.
- If auto-healing is set up for the returned status code, the monitor is **not** auto-paused. Recovery still needs probes to run so it can be verified.

---

## 6. Failure classification

`src/services/failureClassifier.service.js` turns the raw probe result into `{category, code, message, severity, confidence, retryRecommended}`.

| Category | Codes |
|---|---|
| **DNS** | `DNS_NOT_FOUND`, `DNS_SERVFAIL`, `DNS_MISCONFIGURED`, `DNS_TIMEOUT` |
| **DOMAIN** | `DOMAIN_EXPIRED`, `DOMAIN_PARKED`, `DOMAIN_SUSPENDED` |
| **HOSTING** | `PAYMENT_REQUIRED`, `HOSTING_SUSPENDED`, `ACCOUNT_SUSPENDED`, `HOST_UNREACHABLE` |
| **SSL** | `SSL_EXPIRED`, `SSL_INVALID`, `SSL_HOSTNAME_MISMATCH`, `SSL_UNTRUSTED` |
| **HTTP** | `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `RATE_LIMITED`, `SERVER_ERROR`, `SERVICE_UNAVAILABLE`, `UNEXPECTED_STATUS` |
| **NETWORK** | `TIMEOUT`, `CONNECTION_REFUSED`, `CONNECTION_RESET`, `NETWORK_UNREACHABLE` |
| **APPLICATION** | `APPLICATION_ERROR`, `INVALID_RESPONSE`, `UNEXPECTED_CONTENT` |

**Guarding against false positives**

- Body-text signals such as "payment required" or "suspended" only count when they are backed by a second indicator or by a hosting-provider `Server` header.
- DNS `ENOTFOUND` becomes `DOMAIN_EXPIRED` only when **RDAP confirms** the expiry (`src/services/rdap.service.js`). RDAP lookups go to `https://rdap.org/domain/<domain>` with a 2.5 s timeout and are cached in memory: 6 h for successful lookups, 5 min for errors.

---

## 7. Adaptive scheduling and auto-pause

`src/services/adaptiveMonitoring.service.js`

| Situation | Next check |
|---|---|
| Probe UP | The base `interval`; `retryStrategy = NORMAL` |
| 1st failure | Still the base interval, so the 15-minute repeat detector gets clean data |
| Repeated failures | `interval × 2^n`, capped at **30 min** (`BACKOFF`) |
| HTTP 429 with `Retry-After` | Uses the header (seconds or HTTP-date), capped at 30 min |
| Persistent infrastructure failure (domain, hosting, ...) | 30 min |

**Auto-pause** (`checkRepeatedIssueInWindow`) stops a monitor when either:

- `consecutiveFailures ≥ autoPauseThreshold` with the same failure code, or
- the same code repeats `minRepeatCountInWindow` times within its `autoStopWindowMinutes` (15).

A paused monitor gets `isActive = false`, `currentStatus = NEEDS_ATTENTION` and `retryStrategy = MANUAL`, and is unscheduled. The UI then shows the *"Probing paused"* banner and a **Resume** button.

---

## 8. Incidents and the diagnostic engine

### 8.1 Incident lifecycle: `src/services/incident.service.js`

```mermaid
stateDiagram-v2
    [*] --> UP
    UP --> OPEN: probe DOWN
    OPEN --> OPEN: further DOWN probes (evidence grows)
    OPEN --> RESOLVED: probe UP (duration computed)
    RESOLVED --> [*]
```

### 8.2 Diagnostic engine: `src/services/diagnosticEngine.service.js`

The engine is fully deterministic: it is built from rules and templates, with no AI involved. It runs when an incident opens and again at evidence milestones, and **updates** the single report for that incident rather than duplicating it.

| Output | Meaning |
|---|---|
| `observedFacts` | What was measured (status codes, timings, counts) |
| `likelyDiagnosis` | The most probable cause, with a 0–1 `confidence` |
| `unknowns` | What the evidence cannot settle |
| `patterns` | `PERSISTENT_FAILURE`, `INTERMITTENT_FAILURE`, `RECURRING_FAILURE`, `PROGRESSIVE_DEGRADATION` |
| `recommendations` | Concrete next steps for that issue code |

When there is too little data, it returns `INSUFFICIENT_EVIDENCE` instead of guessing.

### 8.3 Response-time intelligence: `src/services/responseTimeIntelligence.service.js`

Computes the average, median, P95, P99, baseline versus recent average, percentage increase, consecutive slow checks, progressive degradation and sudden spikes. Together these can raise `PERFORMANCE_DEGRADATION`.

---

## 9. Analytics

`src/services/analytics.service.js` uses MongoDB aggregation pipelines, scoped to `{monitorId, checkedAt: {$gte, $lte}}`.

| Endpoint | Pipeline |
|---|---|
| `response-time` | Epoch-aligned buckets (`1m 5m 15m 1h 6h 1d`, at most 500) with avg, min, max, `$percentile` P95, and UP/DOWN counts |
| `summary` | Avg, min, max, P95 and P99 latency; uptime % = successful ÷ total checks; total downtime from incidents |
| `latency-distribution` | `$bucket`: 0–100, 100–200, 200–300, 300–500 and 500+ ms, with counts and percentages |
| `availability` | Chronological probe history (default 100, max 300) |
| `incidents` | Total, open and resolved counts; total, average and longest downtime |

> `$percentile` requires **MongoDB 7.0+**.

---

## 10. Render integration

### 10.1 Connecting a key: `src/services/integration.service.js`

1. The user submits a Render API key.
2. The key is checked against Render's `GET /v1/owners` (`render.service.js → verifyRenderApiKey`).
3. It is encrypted with AES-256-GCM (`src/utils/encryption.utils.js`) and stored as `encryptedKey`, `iv` and `authTag`.
4. The API only ever returns `last4`.

### 10.2 Provider detection and ownership

- `src/utils/providerDetector.utils.js` flags a URL as Render-hosted **only** when its hostname exactly matches `onrender.com` or ends in `.onrender.com`. It makes no network calls.
- `src/services/renderOwnership.service.js` lists every service the user's key can access and checks that one has a `serviceDetails.url` whose hostname matches the monitor's.

| Failure reason | Meaning |
|---|---|
| `RENDER_KEY_NOT_CONNECTED` | No Render key is connected |
| `RENDER_KEY_INVALID` | Render rejected the key |
| `SERVICE_NOT_ACCESSIBLE` | The key has no access to that hostname |

### 10.3 Deploy management: `src/services/deploy.service.js`

Every action first decrypts the user's key, then calls Render:

- list services
- retrieve a service
- list deploys, retrieve a deploy
- trigger a deploy, cancel a deploy
- suspend or resume a service

---

## 11. Auto-healing

`src/services/autoHealing.service.js`

### 11.1 Eligibility (`evaluateAutoHealingEligibility`)

All of the following must be true:

- `autoHealingEnabled` is on, and `renderServiceId` is set.
- The probe's HTTP status is in `autoHealingStatusCodes`.
- No `AUTO_HEALING` deployment is already in progress for the open incident.
- **At least 3 of the last 5 incidents** have that status code, **or** the open incident has at least 3 consecutive matching probes.

### 11.2 Attempt limit (`reserveAutoHealingAttempt`)

Attempts are reserved atomically **before** any call to Render:

| State | Action |
|---|---|
| Cooldown (`nextCountdownAt`) expired | Reset the counter to 1 |
| Attempt 1 or 2 | Increment |
| Attempt 3 | Increment and set `nextCountdownAt = now + 30 min` |
| Cooldown active or 3 attempts used | **Blocked** |

If the user declines to resume a suspended service, the reserved attempt is refunded (`declineSuspendedServiceConfirmation`).

### 11.3 Recovery flow (`executeAutoHealing`)

```mermaid
flowchart TD
    A[Eligible + slot reserved] --> B[Create Deployment PENDING]
    B --> C[Decrypt key · re-verify ownership]
    C --> D{Service suspended?}
    D -- Yes, not authorized --> W[resumeStatus WAITING_CONFIRMATION<br/>status FAILED]
    D -- Yes, authorized --> R[RESUMING → poll until active<br/>2 s × 15 attempts]
    R --> X
    D -- No --> X[DEPLOYING · trigger Render deploy]
    X --> V[verifyPingAndResumeMonitoring]
    V -- UP --> OK[COMPLETED · resolve incident ·<br/>re-activate + reschedule monitor]
    V -- DOWN --> F[FAILED with reason]
```

- **Resume authorization** is a one-time opt-in, given either when the monitor is set up (`authorizeAndResumeForSetup`) or later. It is stored as `renderResumeAuthorized`. Authorizations given during setup are held server-side for 15 minutes until the monitor is created.
- **Manual heal** (`POST /monitors/:id/auto-healing/heal`) runs the same flow but skips the eligibility rules.
- **Inspect** (`/auto-healing/inspect`) reports whether the service is suspended, without using up an attempt.

---

## 12. REST API reference

**Base path:** `/api`.
**Auth:** `Authorization: Bearer <JWT>`, required on everything except register, login, health and the legacy routes.
**Error shape:** `{ success: false, code, message }`.

### Health

| Method | Path | Description |
|---|---|---|
| GET | `/` | Service banner |
| GET | `/health` | `{ application, status: "UP" }`, used by the Docker healthcheck |

### Auth: `/api/auth`

| Method | Path | Description |
|---|---|---|
| POST | `/register` | Create a user and return a JWT |
| POST | `/login` | Authenticate and return a JWT |
| GET | `/me` | The current user |

### Monitors: `/api/monitors`

| Method | Path | Description |
|---|---|---|
| POST | `/` | Create a monitor (validated) and run its first probe |
| GET | `/` | Paginated list with open incident counts |
| GET | `/:id` | Details, adaptive state and incident history |
| PATCH | `/:id` | Update and reschedule |
| DELETE | `/:id` | Delete, along with its probe checks, incidents and diagnostics |
| GET | `/:id/diagnostics` | Current diagnosis, report, performance analysis and latest probe |
| POST | `/detect-provider` | Is this URL Render-hosted? |
| POST | `/validate-render-service` | Ownership check for a URL |
| POST | `/authorize-render-resume` | Resume authorization during setup |

### Probe checks and incidents (per monitor)

| Method | Path | Description |
|---|---|---|
| GET | `/:id/probe-checks` | Paginated (`page`, `limit`, `from`, `to`) |
| GET | `/:id/probe-checks/latest` | The most recent probe |
| GET | `/:id/incidents` | Paginated incidents |
| GET | `/:id/incidents/summary` | Counts and downtime |

### Analytics (per monitor)

`GET /:id/analytics/{response-time | summary | latency-distribution | availability | incidents}`

### Auto-healing (per monitor)

| Method | Path | Description |
|---|---|---|
| POST | `/:id/auto-healing/evaluate` | Dry-run eligibility check |
| POST | `/:id/auto-healing/inspect` | Render service state (no attempt used) |
| POST | `/:id/auto-healing/heal` | Manual recovery |
| POST | `/:id/auto-healing/verify-ping` | Wake-up ping; resolves the incident if UP |
| POST | `/:id/auto-healing/authorize-resume` | Grant resume authorization |

### Incidents and issues

| Method | Path | Description |
|---|---|---|
| GET | `/api/incidents` | All of the user's incidents (`status`, `page`, `limit`) |
| GET | `/api/incidents/:incidentId` | One incident (ownership-checked) |
| GET | `/api/incidents/:incidentId/diagnostic` | Its diagnostic report |
| GET | `/api/issues` | The 29 issue definitions |

### Integrations: `/api/integrations`

| Method | Path | Description |
|---|---|---|
| POST | `/verify` | Verify a raw key without storing it |
| POST | `/` | Add an encrypted key |
| GET | `/` | List keys (masked) |
| POST | `/:id/verify` | Re-verify a stored key |
| PATCH | `/:id` | Change the label or rotate the key |
| DELETE | `/:id` | Remove the key |

### Deploys: `/api/deploys`

| Method | Path | Description |
|---|---|---|
| GET | `/services` | Render services the key can access |
| GET | `/services/:serviceId/info` | Service details |
| POST | `/services/:serviceId/suspend` | Suspend |
| POST | `/services/:serviceId/resume` | Resume |
| GET | `/services/:serviceId` | Deploy history |
| POST | `/services/:serviceId` | Trigger a deploy |
| GET | `/services/:serviceId/:deployId` | Deploy details |
| POST | `/services/:serviceId/:deployId/cancel` | Cancel a deploy |

### Legacy (v1)

| Method | Path | Description |
|---|---|---|
| POST | `/api/ping/Test` | One-off probe (`service/probe.service.js`) |
| POST | `/api/monitor` | One-off probe with the redirect-aware engine |

> These two routes are **not authenticated**. See [§18](#18-known-limitations-and-security-gaps).

---

## 13. Frontend

### 13.1 Structure

```text
client/src/
├── App.jsx                 # Router + providers
├── api/client.js           # fetch wrapper; JWT in localStorage → Authorization header
├── config/api.js           # VITE_API_BASE_URL (required at build time)
├── context/
│   ├── AuthContext.jsx     # login / register / logout / current user
│   └── SystemStatusContext.jsx  # global "N monitors need attention" state
├── components/             # Layout, charts, modals, StatusBadge
├── components/ui/          # Card, DataTable, StatCard, Toast, ConfirmDialog, ...
├── pages/                  # One file per route
└── theme/                  # Design tokens + dark theme
```

### 13.2 Routes

| Path | Page | Purpose |
|---|---|---|
| `/login`, `/register` | `LoginPage`, `RegisterPage` | Authentication |
| `/` | `DashboardPage` | Stat cards, endpoints table, search and status filter |
| `/monitors/:id` | `MonitorDetailPage` | KPIs, latency percentiles, uptime bars, latency chart, diagnostics, incidents, auto-healing |
| `/incidents` | `IncidentsPage` | All incidents, filterable |
| `/incidents/:incidentId` | `IncidentDetailPage` | Timeline, live duration, diagnosis |
| `/deploys` | `DeploysPage` | Render services with suspend and resume |
| `/deploys/:serviceId[/:deployId]` | `ServiceDeploysPage` | Deploy history, details, trigger and cancel |
| `/integrations` | `IntegrationsPage` | Manage Render API keys |
| `/activity` | `ActivityPage` | Activity log |

Every route except login and register is wrapped in `ProtectedRoute`. Unknown paths redirect to `/`.

### 13.3 Notable components

| Component | Role |
|---|---|
| `AppLayout` | Sidebar, breadcrumbs, attention pill; refreshes the monitor list **every 30 s** |
| `MonitorModal` | Create and edit monitors, including Render detection and auto-healing setup |
| `AvailabilityTimeline` + `ProbeInspectorModal` | Bars colored by outcome; click one to open the probe details drawer |
| `ResponseTimeChart` | Recharts chart of avg, min and max with incident reference lines |
| `LatencyDistributionChart` | Latency histogram |
| `AutoHealingModal`, `HealRecoveryModal` | Configure healing, run it and watch the recovery |
| `IntegrationModal` | Add, verify and rotate Render keys |
| `StatusBadge` | One mapping for `UP DOWN DEGRADED NEEDS_ATTENTION PENDING HEALING PAUSED OPEN RESOLVED ...` |

---

## 14. Security model

| Area | Implementation |
|---|---|
| Passwords | bcrypt, 12 rounds; never returned |
| Sessions | JWT (`JWT_SECRET`, `JWT_EXPIRES_IN`); `authMiddleware` checks the token and loads the user |
| Tenant isolation | Every query is scoped by `req.user._id`; incident and diagnostic lookups check ownership |
| Secrets at rest | Render keys use AES-256-GCM with a random 12-byte IV and an auth tag. `ENCRYPTION_KEY` is either 64 hex characters or hashed with SHA-256 into a 32-byte key |
| Secret exposure | Encrypted fields are `select: false` and removed from JSON; only `last4` is returned |
| Third-party actions | Ownership is re-checked against Render before every recovery |
| SSRF guard | `utls/request.validator.js`: http/https only, no credentials in URLs, and blocks `localhost`, `*.localhost`, `*.local` and `*.internal`. Applied to monitor URLs and to every redirect hop |
| Response bounds | Body snippets ≤ 8 KB; a 1 MB response limiter (`utls/response.limitar.js`) |
| CORS | Allowlist only: `FRONTEND_URL`, `CORS_ORIGINS` and the Vite dev origins |
| Logging | Morgan replaces query parameters matching `token|key|secret|password|auth|jwt|credential` with `[REDACTED]` |
| Container | Runs as the non-root `node` user; the port is bound to `127.0.0.1` behind Nginx |

---

## 15. Configuration

### Backend (`.env`)

| Variable | Required | Default | Purpose |
|---|:---:|---|---|
| `MONGODB_URI` | ✅ | | MongoDB connection string |
| `JWT_SECRET` | ✅ | | JWT signing secret |
| `ENCRYPTION_KEY` | ✅ | | 64-hex-character key (or any passphrase, which is hashed) for Render keys |
| `JWT_EXPIRES_IN` | | `1d` | Token lifetime |
| `PORT` | | `5000` | HTTP port |
| `NODE_ENV` | | | `production` switches Morgan to the `combined` format |
| `FRONTEND_URL` | | | Allowed CORS origin |
| `CORS_ORIGINS` | | | Extra comma-separated origins |
| `PROBE_CHECK_TTL_DAYS` | | `30` | ProbeCheck retention; `0` keeps them forever |

### Frontend (`client/.env`)

| Variable | Required | Purpose |
|---|:---:|---|
| `VITE_API_BASE_URL` | ✅ | API origin; the app throws at startup if it is missing |

> **Changing `ENCRYPTION_KEY` makes every stored Render key unreadable.** Users would have to reconnect their integrations.

---

## 16. Deployment

```mermaid
flowchart LR
    Dev[git push] --> V[Vercel build<br/>client/]
    Dev --> VPS[Civo VPS<br/>docker compose up -d --build]
    VPS --> N[Nginx :443 → 127.0.0.1:5000]
    N --> C[lazarus-monitor-api container]
    C --> A[(MongoDB Atlas)]
```

**Dockerfile**

- Multi-stage build on `node:22-alpine`.
- Installs production dependencies only (`npm ci --omit=dev`).
- Runs as the non-root `node` user and exposes port 5000.

**docker-compose.yml**

- Service `lazarus-api`, container `lazarus-monitor-api`, `restart: unless-stopped`, `init: true`.
- Port `127.0.0.1:5000:5000`, so it is reachable only through Nginx.
- Healthcheck: `fetch('/health')` every 30 s (5 s timeout, 3 retries, 20 s start period).

**Nginx**

- Terminates TLS and proxies to `127.0.0.1:5000`.
- Set `FRONTEND_URL` to the Vercel origin so CORS accepts it.

**Frontend**

- Build `client/` on Vercel with `VITE_API_BASE_URL` pointing at the Nginx HTTPS origin.

---

## 17. Testing

```bash
npm test
```

There are 14 suites using `node:test` and `node:assert/strict`. They need a reachable MongoDB (`MONGODB_URI`).

| Suite | Covers |
|---|---|
| `integration.test.js` | Auth and monitor CRUD end to end |
| `probeChecks_incidents.test.js` | Probe history and incident open/resolve |
| `scheduler.test.js` | Timers, overlap guard, unscheduling |
| `failureClassifier_adaptive.test.js` | Classification, backoff, auto-pause |
| `diagnosticEngine.test.js` | Patterns, reports, insufficient evidence |
| `analytics.test.js` | Aggregation pipelines |
| `integrations.test.js` | Key encryption, masking, verification |
| `deploys.test.js`, `deployment.test.js` | Render deploy APIs and the deployment audit model |
| `providerDetector.test.js`, `renderOwnership.test.js` | Render detection and ownership |
| `autoHealingDecision.test.js` | Eligibility, attempt limits, cooldown |
| `cors.test.js` | Origin allowlist |
| `morganLogging.test.js` | Log redaction |

> The `test` script in `package.json` names each suite explicitly. A new test file only runs once it is added to that list.

---

## 18. Known limitations and security gaps

### Limitations

- **Single process.** The scheduler keeps its timers in memory, so running several API replicas would probe every monitor more than once.
- **Single region.** All probes come from the VPS.
- **Render only.** Auto-healing and deploys support only Render, and there is no rollback to an earlier deploy.
- **External RDAP.** Domain-expiry detection depends on `rdap.org` being available.
- **Polling.** The dashboard polls every 30 s; there are no WebSocket or SSE pushes.
- **Process-local auth cache.** Setup-time resume authorizations are lost if the API restarts.

### Security gaps to fix

> [!IMPORTANT]
> These were found while reviewing the code for this document.

1. **The SSRF guard does not block IP addresses.** `validateRequestUrl` only rejects hostnames such as `localhost`. Literal or resolved private, loopback and link-local addresses are still allowed (for example `127.0.0.1`, `10.0.0.5`, or the cloud metadata IP `169.254.169.254`). `ipaddr.js` is installed but never used.
   **Fix:** resolve the hostname, then reject `loopback`, `private`, `linkLocal`, `uniqueLocal` and `unspecified` ranges with `ipaddr.js`. Do this for the initial URL and for every redirect hop.
2. **The legacy probe routes are public.** `POST /api/ping/Test` and `POST /api/monitor` have no `authMiddleware`, so anyone can make the server send requests.
   **Fix:** remove these routes, or protect them with auth and rate limiting.
3. **There is no rate limiting** on `/api/auth/login` or `/api/auth/register`.
4. **The JWT is stored in `localStorage`,** where a successful XSS attack could read it. An `httpOnly` cookie would be safer.
5. **Leftover debug log.** `utls/response.limitar.js` still contains a `console.log(contentLength)`.

---

<p align="center"><sub>Lazarus Monitor · Technical documentation</sub></p>
