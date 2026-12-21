# Lazarus Monitor

### Monitor. Diagnose. Recover.

**An intelligent uptime monitoring platform that doesn't just detect failures — it understands them and helps recover your services.**

Lazarus Monitor is a full-stack MERN application that continuously monitors API endpoints, tracks response times and availability, diagnoses failures, and provides controlled auto-healing for user-owned Render services.

    ![alt text](image.png)

---

## 01. Overview

Traditional uptime monitoring tools tell developers when an application goes down. However, they often leave the most important questions unanswered:

- Why did the service fail?
- Is the failure temporary or persistent?
- Is the problem related to DNS, SSL, hosting, or the application?
- Can the service recover without manual intervention?

**Lazarus Monitor addresses these problems** through intelligent monitoring, deterministic diagnostics, adaptive scheduling, and controlled service recovery.

It transforms traditional UP/DOWN monitoring into a more complete service reliability platform.

## 02. Features

### Endpoint Monitoring
- Monitor HTTP/HTTPS endpoints at configurable intervals.
- Track response times, latency, status codes, and availability.
- Configure expected HTTP status codes.
- Maintain historical probe records.
- Automatically track service incidents.

### Intelligent Diagnostics
- Classifies failures into seven categories: DNS, DOMAIN, HOSTING, SSL, HTTP, NETWORK, and APPLICATION.
- Uses a deterministic, rule-based diagnostic engine.
- Generates likely diagnoses, observed facts, and recommended actions.
- Detects persistent, intermittent, recurring, and progressively degrading failures.

### Adaptive Scheduling
- Implements exponential backoff for repeated failures.
- Respects the `Retry-After` response header.
- Automatically pauses monitors experiencing repeated failures.
- Avoids unnecessary requests to permanently broken endpoints.

### Performance Analytics
- Average, minimum, and maximum response times.
- P95 and P99 latency measurements.
- Uptime and downtime statistics.
- Latency distribution and availability timelines.
- Historical incident analytics.

### Render Integration
- Securely connect Render accounts through API keys.
- View connected services and deployment history.
- Trigger and cancel deployments.
- Suspend and resume services.
- Manage Render services directly through the dashboard.

### Controlled Auto-Healing
- Detects eligible Render service failures.
- Verifies ownership before recovery operations.
- Supports authorized service resumption and redeployment.
- Enforces automatic recovery attempt limits.
- Verifies service health after recovery.

## 03. Auto-Healing Workflow

One of Lazarus Monitor's most important capabilities is its controlled auto-healing mechanism.

Instead of blindly redeploying a failed service, Lazarus evaluates the failure, verifies service ownership, checks recovery limits, and verifies the result.

```mermaid
flowchart TD
    A["Endpoint Probe Fails"] --> B{"Auto-Healing Enabled?"}
    B -- No --> C["Adaptive Backoff / Auto-Pause"]
    B -- Yes --> D{"Render Ownership Verified?"}
    D -- No --> E["Recovery Blocked"]
    D -- Yes --> F{"Recovery Limit Available?"}
    F -- No --> G["Stop Recovery Attempts"]
    F -- Yes --> H{"Service Suspended?"}
    H -- Yes --> I["Check Resume Authorization"]
    I --> J["Resume Service"]
    H -- No --> K["Trigger Redeployment"]
    J --> K
    K --> L["Verify Service Health"]
    L --> M["Resolve Incident"]
```

### Recovery Safety Mechanisms

| Mechanism | Purpose |
|---|---|
| Ownership verification | Prevents recovery of services not owned by the connected account. |
| Resume authorization | Requires explicit authorization before resuming suspended services. |
| Attempt limits | Maximum 3 automatic deployments within 30 minutes. |
| Healthy-monitor guard | Prevents unnecessary recovery operations on healthy services. |
| Wake-up verification | Checks that the service actually becomes available after deployment. |
| Deployment audit trail | Records manual and automatic deployment activity. |

## 04. Screenshots

Explore the Lazarus Monitor interface and its main capabilities.

| Dashboard | Monitor Details |
|---|---|
| ![Dashboard](docs/screenshots/monitors.png) | ![Monitor Details](docs/screenshots/monitor-detail.png) |

| Incident Management | Render Integration |
|---|---|
| ![Incidents](docs/screenshots/incidents.png) | ![Integrations](docs/screenshots/integrations.png) |

| Auto-Healing |
|---|
| ![Auto-Healing](docs/screenshots/auto-healing.png) |

**Demo Video:** [Watch Lazarus Monitor in Action](YOUR_DEMO_VIDEO_LINK)

## 05. Technology & Architecture

Lazarus Monitor is built using the MERN stack, with additional infrastructure and security technologies.

| Layer | Technologies |
|---|---|
| Frontend | React 19, Vite 6 |
| Backend | Node.js, Express 5 |
| Database | MongoDB 7+, Mongoose |
| Authentication | JWT, bcryptjs |
| Security | AES-256-GCM, Zod, ipaddr.js |
| Analytics | MongoDB Aggregation Pipelines, Recharts |
| Infrastructure | Docker, Docker Compose, Nginx |
| Hosting | Vercel, Civo VPS, MongoDB Atlas |
| Testing | Node.js Built-in Test Runner |

### High-Level Architecture

```mermaid
flowchart LR
    U["User"] --> FE["React Dashboard"]
    FE -->|"HTTPS"| NG["Nginx Reverse Proxy"]
    NG --> BE["Node.js / Express API"]
    BE --> DB[("MongoDB Atlas")]
    BE --> P["Monitoring Scheduler"]
    P --> T["External API Endpoints"]
    BE --> R["Render API"]
```

The backend runs in a Docker container on a Civo VPS, with Nginx handling reverse proxying and HTTPS. The frontend is deployed on Vercel, and MongoDB Atlas provides persistent database storage.

For detailed architecture, internal components, and database design, see **[Architecture Documentation](docs/ARCHITECTURE.md)**.

## 06. Installation & Setup

### Prerequisites

- Node.js 20 or later.
- MongoDB 7.0 or later.
- npm.
- Optional: Render account and API key for integration features.

### Clone the Repository

```bash
git clone YOUR_REPOSITORY_URL
cd YOUR_REPOSITORY_NAME
```

### Install Dependencies

```bash
# Backend dependencies
npm install

# Frontend dependencies
cd client
npm install
cd ..
```

### Configure Environment Variables

Create the environment files:

```bash
cp .env.example .env
cp client/.env.example client/.env
```

Configure the required variables:

| Variable | Description |
|---|---|
| `MONGODB_URI` | MongoDB connection string |
| `JWT_SECRET` | JWT signing secret |
| `ENCRYPTION_KEY` | 32-byte encryption key in hexadecimal format |
| `PORT` | Backend server port |
| `NODE_ENV` | Application environment |
| `FRONTEND_URL` | Allowed frontend origin |
| `CORS_ORIGINS` | Additional allowed origins |
| `PROBE_CHECK_TTL_DAYS` | Probe history retention period |
| `VITE_API_BASE_URL` | Frontend backend API URL |

**Important:** Never commit `.env` files, credentials, API keys, or encryption secrets to GitHub.

## 07. Security & Testing

### Security

Lazarus Monitor incorporates multiple security mechanisms:

- JWT-based authentication and user-scoped database queries.
- Password hashing using bcryptjs.
- SSRF protection against localhost, private IPs, and unsafe redirect targets.
- AES-256-GCM encryption for stored Render API keys.
- Backend-side Render service ownership verification.
- Explicit CORS allowlisting.
- Sensitive information redaction in request logs.

### Testing

The project uses Node.js's built-in testing framework.

Run the test suite:

```bash
npm test
```

The tests cover authentication, monitoring, incident management, diagnostics, analytics, Render integration, auto-healing, and platform security.

## 08. Documentation & Author

### Technical Documentation

| Document | Description |
|---|---|
| [Architecture](docs/ARCHITECTURE.md) | System architecture, database design, internal components, and implementation details. |
| [API Reference](docs/API.md) | API endpoints, request parameters, responses, and authentication. |
| [Deployment Guide](docs/DEPLOYMENT.md) | Production infrastructure, Docker, Civo VPS, Nginx, and HTTPS configuration. |

### Known Limitations

- The monitoring scheduler currently runs inside a single backend process.
- Automated recovery and deployment management currently support Render.
- Monitoring checks originate from a single server location.
- Domain expiration information depends on third-party RDAP lookups.
- Automatic recovery does not currently support rollback to previous deployments.
- The dashboard uses polling rather than real-time push updates.

### Author

**Tanmay Santosh Joshi**

Full-Stack Developer | Backend Engineering | System Design

- GitHub: [Your GitHub Profile](YOUR_GITHUB_PROFILE)
- Contact: YOUR_EMAIL

---

<p align="center">
  <strong>Lazarus Monitor</strong>
  <br/>
  <em>Because detecting downtime is only the beginning.</em>
</p>
