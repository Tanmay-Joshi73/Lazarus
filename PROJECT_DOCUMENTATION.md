# Lazarus Monitor — Project Architecture & Achievement Documentation

## 1. Executive Summary

**Lazarus Monitor** is a full-stack uptime monitoring, failure-classification, adaptive-scheduling, and analytics platform built on Node.js, Express, MongoDB/Mongoose, and React + Vite.

Beyond basic HTTP up/down pinging, the platform:
- Enforces SSRF-safe probing with redirect revalidation and bounded response inspection.
- Stores every probe execution in an append-only `ProbeChecks` logbook with configurable TTL retention.
- Tracks continuous downtime events in `Incidents` with concurrency-safe partial unique indexing.
- Classifies failures deterministically across 7 categories (`DNS`, `DOMAIN`, `HOSTING`, `SSL`, `HTTP`, `NETWORK`, `APPLICATION`) with RDAP domain-expiration verification.
- Adapts check frequency (exponential backoff, `Retry-After` respect, and automatic monitor pausing on repeated identical failures within a 15-minute window or consecutive threshold).
- Generates rule-based, evidence-backed diagnostic reports (`IncidentDiagnostic`) without any external LLM/AI dependencies.
- Computes time-series latency (`Avg`, `Min`, `Max`, `P95`, `P99`), latency distribution histograms, availability timelines, and incident analytics using MongoDB aggregation pipelines.
- Provides a dark-theme React dashboard with Recharts visualizations, accessible UI primitives, and responsive layouts down to 375px.

---

## 2. Technology Stack

| Layer | Technologies |
|---|---|
| **Backend Runtime & Framework** | Node.js (CommonJS), Express.js (`express`), `cors`, `dotenv` |
| **Database & ODM** | MongoDB (v7.0+ `$percentile`, `$bucket`, TTL, partial unique indexes), Mongoose (`mongoose`) |
| **Auth & Validation** | JSON Web Tokens (`jsonwebtoken`), password hashing (`bcryptjs`), input validation (`zod`), SSRF URL validation (`ipaddr.js` / `utls/request.validator.js`) |
| **Frontend** | React 19, Vite 6, `react-router-dom` v7, `lucide-react`, `recharts` |
| **Testing** | Node.js built-in test runner (`node:test`) + `node:assert/strict` |

---

## 3. Database Architecture & Collections

### 3.1 `Users` (`src/models/user.model.js`)
- **Fields**: `name`, `email` (lowercase, trimmed, regex-validated), `password` (`select: false`, bcrypt hashed with 12 salt rounds in pre-save hook only when modified), `createdAt`, `updatedAt`.
- **Indexes**: Unique index on `{ email: 1 }`.
- **Security**: `toJSON` and `toObject` transforms strip `password` and `__v`.

### 3.2 `Monitors` (`src/models/monitor.model.js`)
- **Configuration Fields**: `userId` (ref `User`), `name`, `url`, `method`, `interval` (10–86400s), `timeout` (1000–60000ms), `expectedStatusCodes` (`[Number]`, 100–599), `isActive`, `autoPauseEnabled` (default `true`), `autoPauseThreshold` (default `6`).
- **Current State Fields** (no embedded historical arrays): `currentStatus` (`UP | DOWN | DEGRADED | NEEDS_ATTENTION | PENDING`), `lastCheckedAt`, `lastResponseTime`, `currentFailureCode`, `currentFailureCategory`, `currentFailureMessage`, `currentFailureSeverity`, `currentFailureConfidence`, `consecutiveFailures`, `nextCheckAt`, `retryStrategy` (`NORMAL | BACKOFF | MANUAL`).
- **Indexes**: `{ userId: 1, isActive: 1 }`, `{ userId: 1, createdAt: -1 }`.

### 3.3 `ProbeChecks` (`src/models/probeCheck.model.js`)
- **Purpose**: Immutable, append-only historical logbook of every individual probe attempt.
- **Fields**: `monitorId` (ref `Monitor`), `status` (`UP | DOWN`), `responseTime`, `httpStatusCode`, `errorType`, `errorMessage`, `failureCategory`, `failureCode`, `failureMessage`, `severity`, `confidence`, `retryRecommended`, `checkedAt`, `createdAt`, `updatedAt`.
- **Indexes**:
  - `{ monitorId: 1 }`
  - `{ monitorId: 1, checkedAt: -1 }`
  - `{ status: 1, checkedAt: -1 }`
  - TTL index on `{ checkedAt: 1 }` configured via `PROBE_CHECK_TTL_DAYS` (default `30` days; `0` disables TTL).

### 3.4 `Incidents` (`src/models/incident.model.js`)
- **Purpose**: Tracks continuous downtime intervals (`UP`/`PENDING` → `DOWN` opens; `DOWN` → `UP` resolves).
- **Fields**: `monitorId` (ref `Monitor`), `status` (`OPEN | RESOLVED`), `cause`, `failureCategory`, `failureCode`, `startedAt`, `resolvedAt`, `duration` (ms), `createdAt`, `updatedAt`.
- **Indexes**:
  - `{ monitorId: 1, startedAt: -1 }`
  - Partial unique index on `{ monitorId: 1 }` with `partialFilterExpression: { status: "OPEN" }` to guarantee at most one `OPEN` incident per monitor under concurrent probes.

### 3.5 `IssueDefinitions` (`src/models/issueDefinition.model.js`)
- **Purpose**: Catalog of 29 structured issue codes across 7 categories (`DNS`, `DOMAIN`, `HOSTING`, `SSL`, `HTTP`, `NETWORK`, `APPLICATION`), seeded on startup by `seedIssueDefinitions()` (`src/services/issueDefinition.service.js`).
- **Fields**: `code` (unique), `category`, `name`, `description`, `defaultSeverity`, `autoStopEnabled`, `autoStopWindowMinutes` (`15`), `minRepeatCountInWindow` (`2` for `DOMAIN`/`HOSTING`/`SSL_EXPIRED`, `3` for others).

### 3.6 `IncidentDiagnostics` (`src/models/incidentDiagnostic.model.js`)
- **Purpose**: Stores rule-based diagnostic reports per incident without duplicating reports on repeated failures.
- **Fields**: `incidentId` (unique ref `Incident`), `monitorId` (ref `Monitor`), `category`, `code`, `severity`, `confidence` (`0–1`), `title`, `description`, `observedFacts`, `likelyDiagnosis`, `unknowns`, `evidence`, `patterns`, `recommendations`, `similarPastIncidentsCount`, `incidentStartedAt`, `detectedAt`, `lastAnalyzedAt`.
- **Indexes**: `{ monitorId: 1, detectedAt: -1 }`, unique `{ incidentId: 1 }`.

---

## 4. Core Backend Subsystems

### 4.1 Database & Startup (`src/config/database.js`, `server.js`, `src/app.js`)
- Connects to MongoDB via `MONGODB_URI` before `app.listen()` starts accepting HTTP traffic.
- Detects replica-set / sharded cluster support (`hello` command) to use Mongoose transactions where supported, falling back to atomic operations + unique indexes on standalone `mongod`.
- Seeds `IssueDefinition` records and starts the recurring monitor scheduler after DB connection succeeds; handles `SIGINT`/`SIGTERM` cleanly.

### 4.2 Authentication & Security (`src/middleware/auth.middleware.js`, `src/services/auth.service.js`, `src/utils/`)
- `bcryptjs` password hashing (`12` rounds) and `jsonwebtoken` signing/verification (`JWT_SECRET`, `JWT_EXPIRES_IN`).
- `authMiddleware` validates `Bearer <token>`, verifies signature & expiration, loads the user from MongoDB, and attaches safe fields to `req.user`.
- All monitor, probe-check, incident, and analytics queries are strictly scoped by `req.user._id`.
- Preserves SSRF protection (`utls/request.validator.js`) and bounded response-body inspection (`<= 8192` bytes in `service/monitor.service.js` on non-2xx text responses).

### 4.3 Probe Execution & Adaptive Monitoring (`src/services/monitor.service.js`, `src/services/adaptiveMonitoring.service.js`, `src/scheduler/monitor.scheduler.js`)
- `executeProbeForMonitor(monitor)`:
  1. Calls existing `probeUrl(monitor.url)` in `service/monitor.service.js`.
  2. Evaluates `UP` vs `DOWN` strictly against `monitor.expectedStatusCodes`.
  3. On failure, runs `classifyFailure()` (`src/services/failureClassifier.service.js`) and `checkRepeatedIssueInWindow()`.
  4. Computes `computeAdaptiveSchedule()` (first failure keeps `baseIntervalMs` so the 15-minute repeat detector can confirm persistent issues; subsequent failures apply exponential backoff up to 30m, `Retry-After` on HTTP 429, or auto-stop when consecutive identical errors or 15-minute window threshold is reached).
  5. Atomically updates `Monitor`, appends a `ProbeCheck`, transitions `Incident`s, and triggers `analyzeAndSaveIncidentDiagnostic()` on new incidents or material evidence milestones.
  6. Reschedules or unschedules the monitor in `monitor.scheduler.js`.
- `monitor.scheduler.js`: Maintains per-monitor `setInterval` timers for `isActive: true` monitors with an in-flight `runningProbes` guard to prevent overlapping probes.

### 4.4 Failure Classification & RDAP (`src/services/failureClassifier.service.js`, `src/services/rdap.service.js`)
- Classifies `DNS`, `DOMAIN`, `HOSTING`, `SSL` (`SSL_EXPIRED`, `SSL_HOSTNAME_MISMATCH`, `SSL_UNTRUSTED`, `SSL_INVALID`), `HTTP` (`401`, `403`, `404`, `429`, `500`, `502`, `503`, `504`), `NETWORK`, and `APPLICATION` failures using corroborating signals (requiring multiple indicators or hosting headers before classifying body snippets as `PAYMENT_REQUIRED` or `HOSTING_SUSPENDED`).
- `rdap.service.js` extracts registrable domains, queries `https://rdap.org/domain/<domain>` with a `2500ms` timeout, and caches results in memory (`6h` for hits, `5m` for errors) so DNS `ENOTFOUND` only maps to `DOMAIN_EXPIRED` when RDAP confirms expiration.

### 4.5 Rule-Based Intelligent Diagnostic Engine (`src/services/diagnosticEngine.service.js`, `src/services/responseTimeIntelligence.service.js`)
- Zero LLM/AI dependencies; 100% deterministic rules and templates.
- `analyzeResponseTimes()` computes `average`, `median`, `p95`, `p99`, `baselineAverage`, `recentAverage`, `percentageIncrease`, `consecutiveSlowCount`, `isProgressivelyDegrading`, and `hasSuddenSpike` to detect `PERFORMANCE_DEGRADATION`.
- `detectPatterns()` identifies `PERSISTENT_FAILURE`, `INTERMITTENT_FAILURE`, `PROGRESSIVE_DEGRADATION`, and `RECURRING_FAILURE` across bounded monitor history.
- Outputs structured reports separating `observedFacts`, `likelyDiagnosis`, `unknowns`, and actionable `recommendations` (returning `INSUFFICIENT_EVIDENCE` when data is insufficient).

### 4.6 Analytics Pipelines (`src/services/analytics.service.js`)
- Uses MongoDB aggregation pipelines scoped by `{ monitorId, checkedAt: { $gte, $lte } }`:
  - **Response-Time Time-Series**: Epoch-aligned bucketing (`1m`, `5m`, `15m`, `1h`, `6h`, `1d`) with `$avg`, `$min`, `$max`, `$percentile` (P95), and UP/DOWN counts (capped at 500 buckets).
  - **Summary Statistics**: Overall latency (`Avg`, `Min`, `Max`, `P95`, `P99`), measured-check `uptimePercentage` (`successfulChecks / totalChecks * 100`), and incident downtime totals.
  - **Latency Distribution**: `$bucket` across `0-100ms`, `100-200ms`, `200-300ms`, `300-500ms`, `500ms+` with counts and percentages.
  - **Availability Timeline**: Bounded chronological `ProbeCheck` history (default `100`, max `300`).
  - **Incident Analytics**: Historical incident list plus total/open/resolved counts, total downtime, average downtime, and longest incident.

---

## 5. REST API Surface

### Authentication (`/api/auth`)
- `POST /api/auth/register` — Register user & return JWT.
- `POST /api/auth/login` — Authenticate user & return JWT.
- `GET /api/auth/me` — Return authenticated user profile (protected).

### Monitors & Diagnostics (`/api/monitors`, all protected)
- `POST /api/monitors` — Create monitor (with SSRF validation) & run initial probe.
- `GET /api/monitors` — Paginated list of user's monitors with open incident counts.
- `GET /api/monitors/:id` — Monitor details, adaptive/diagnostic state, and paginated incident history.
- `PATCH /api/monitors/:id` — Update allowed monitor fields & reschedule.
- `DELETE /api/monitors/:id` — Delete monitor and cascade-delete `Incident`, `ProbeCheck`, and `IncidentDiagnostic` records.
- `GET /api/monitors/:id/diagnostics` — Current diagnostic state, `IncidentDiagnostic` report, `performanceAnalysis`, and latest `ProbeCheck`.
- `GET /api/monitors/:id/probe-checks` — Paginated `ProbeCheck` history (`?page=&limit=&from=&to=`).
- `GET /api/monitors/:id/probe-checks/latest` — Most recent `ProbeCheck`.
- `GET /api/monitors/:id/incidents` — Paginated incidents for a monitor.
- `GET /api/monitors/:id/incidents/summary` — Downtime & incident count summary.
- `GET /api/monitors/:id/analytics/response-time` — Bucketed latency time-series.
- `GET /api/monitors/:id/analytics/summary` — Summary latency & uptime stats.
- `GET /api/monitors/:id/analytics/latency-distribution` — Latency histogram buckets.
- `GET /api/monitors/:id/analytics/availability` — Chronological availability bars.
- `GET /api/monitors/:id/analytics/incidents` — Incident analytics & list.

### Incidents & Issue Catalog (`/api/incidents`, `/api/issues`, all protected)
- `GET /api/incidents` — All incidents across the authenticated user's monitors (`?status=&page=&limit=`).
- `GET /api/incidents/:incidentId` — Single incident details (ownership-verified).
- `GET /api/incidents/:incidentId/diagnostic` — Incident diagnostic report (ownership-verified).
- `GET /api/issues` — List of all 29 seeded `IssueDefinition` records.

---

## 6. Frontend Architecture (`client/`)

### 6.1 Design System & UI Primitives
- **Tokens & Theme**: [client/src/theme/design-tokens.css](file:///home/tanmay-joshi/Desktop/Lazarus-v2/client/src/theme/design-tokens.css), [client/src/theme/index.css](file:///home/tanmay-joshi/Desktop/Lazarus-v2/client/src/theme/index.css), [client/src/index.css](file:///home/tanmay-joshi/Desktop/Lazarus-v2/client/src/index.css) — Dark-theme CSS variables, >= 4.5:1 contrast, visible `:focus-visible` rings, responsive down to 375px.
- **Status Palette & Badge**: [client/src/components/StatusBadge.jsx](file:///home/tanmay-joshi/Desktop/Lazarus-v2/client/src/components/StatusBadge.jsx) — Maps `UP`, `COLD_START`, `DEGRADED`, `NEEDS_ATTENTION`, `DOWN`, `HEALING`, `FAILED`, `PAUSED`, `PENDING`, `OPEN`, `RESOLVED` to readable labels, icons, dots, and tooltips.
- **Reusable Primitives (`client/src/components/ui/`)**: `Card`, `CardHeader`, `PageHeader`, `StatCard`, `DataTable`, `EmptyState`, `LoadingSkeleton`, `ErrorBanner`, `ConfirmDialog`, `ToastProvider`/`useToast`.

### 6.2 Shell & Pages
- **App Shell** ([AppLayout.jsx](file:///home/tanmay-joshi/Desktop/Lazarus-v2/client/src/components/AppLayout.jsx), [SystemStatusContext.jsx](file:///home/tanmay-joshi/Desktop/Lazarus-v2/client/src/context/SystemStatusContext.jsx)): Top navigation (`Monitors`, `Incidents`, `Integrations`, `Activity`), global `"All systems healthy"` / `"N monitor(s) need attention"` pill, user dropdown menu, and mobile hamburger drawer.
- **Monitors Overview** ([DashboardPage.jsx](file:///home/tanmay-joshi/Desktop/Lazarus-v2/client/src/pages/DashboardPage.jsx)): 5 list-computed stat cards (`Total`, `Up`, `Needs attention`, `Down`, `Open incidents`), search + status filter, 9-column table with relative timestamps + `"Stale"` detection (`> 3x` interval), and `Check now` / `Open` / `Edit` / `Delete` actions.
- **Monitor Detail & Analytics** ([MonitorDetailPage.jsx](file:///home/tanmay-joshi/Desktop/Lazarus-v2/client/src/pages/MonitorDetailPage.jsx)):
  - Header with `Check now`, `Pause`/`Resume`, `Edit`, `Delete`, and `"Probing paused"` / `"Stale"` banners.
  - **Intelligent Diagnostics** card leading with *"What should I do?"*, *"What happened"*, and *"Why we think so"*.
  - **Auto-Healing & Recovery** UI placeholder panel.
  - 6 metric cards with warning/error tones for degraded values.
  - **ResponseTimeChart** (Recharts `ComposedChart` with legend, range selector, tooltip, and incident start/recovery `ReferenceLine`s).
  - **AvailabilityTimeline** (outcome-colored bars + legend + hover tooltip + click-to-open slide-over `ProbeInspectorModal` drawer).
  - **LatencyDistributionChart** (compact Recharts `BarChart`).
  - Incident table with classification, live duration for `OPEN` incidents, and links to incident detail.
- **Incidents & Incident Detail** ([IncidentsPage.jsx](file:///home/tanmay-joshi/Desktop/Lazarus-v2/client/src/pages/IncidentsPage.jsx), [IncidentDetailPage.jsx](file:///home/tanmay-joshi/Desktop/Lazarus-v2/client/src/pages/IncidentDetailPage.jsx)): Incident list with status filtering, plus incident detail view with vertical event timeline, summary card, right-hand monitor card, and UI-only Notes + Mark resolved placeholders.
- **Integrations & Activity** ([IntegrationsPage.jsx](file:///home/tanmay-joshi/Desktop/Lazarus-v2/client/src/pages/IntegrationsPage.jsx), [ActivityPage.jsx](file:///home/tanmay-joshi/Desktop/Lazarus-v2/client/src/pages/ActivityPage.jsx)): Integrations placeholder (`EmptyState`) and Activity audit log table with expandable rows, filters, pagination, and `USE_MOCK_ACTIVITY_DATA` flag.

---

## 7. Verification Summary

- **Backend Test Suite (`npm test`)**: **18/18 tests passing** across 6 test files (`tests/integration.test.js`, `tests/probeChecks_incidents.test.js`, `tests/scheduler.test.js`, `tests/failureClassifier_adaptive.test.js`, `tests/analytics.test.js`, `tests/diagnosticEngine.test.js`) against `mongod` v7.0.29.
- **Frontend Production Build (`npm run build --prefix client`)**: Vite build succeeds cleanly (`2230` modules transformed, zero errors).

---

## 8. Environment Variables

```env
MONGODB_URI=mongodb://127.0.0.1:27017/lazarus-monitor
JWT_SECRET=lazarus-dev-jwt-secret-change-in-production
JWT_EXPIRES_IN=1d
PORT=5000
PROBE_CHECK_TTL_DAYS=30
```

