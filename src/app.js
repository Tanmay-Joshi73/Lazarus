const express = require("express");
const cors = require("cors");
const morgan = require("morgan");

const pingRoutes = require("../routes/ping.routes");
const legacyMonitorRoutes = require("../routes/monitor.routes");
const authRoutes = require("./routes/auth.routes");
const monitorRoutes = require("./routes/monitor.routes");
const incidentRoutes = require("./routes/incident.routes");
const issueRoutes = require("./routes/issue.routes");
const integrationRoutes = require("./routes/integration.routes");
const deployRoutes = require("./routes/deploy.routes");

const app = express();

const DEFAULT_ALLOWED_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173"
];

const configuredOrigins = (process.env.CORS_ORIGINS || "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

const allowedOrigins = Array.from(
    new Set([...DEFAULT_ALLOWED_ORIGINS, ...configuredOrigins])
);

const SENSITIVE_QUERY_PARAM = /(token|key|secret|password|auth|jwt|credential)/i;

// Redact sensitive query parameters if ever supplied while keeping normal query strings intact.
morgan.token("url", (req) => {
    const rawUrl = req.originalUrl || req.url || "/";
    const qIndex = rawUrl.indexOf("?");
    if (qIndex === -1) return rawUrl;

    const pathname = rawUrl.slice(0, qIndex);
    const search = rawUrl.slice(qIndex + 1);
    const params = new URLSearchParams(search);
    let mutated = false;
    for (const key of params.keys()) {
        if (SENSITIVE_QUERY_PARAM.test(key)) {
            params.set(key, "[REDACTED]");
            mutated = true;
        }
    }
    return mutated ? `${pathname}?${params.toString()}` : rawUrl;
});

const morganFormat = process.env.NODE_ENV === "production" ? "combined" : "dev";

// Middleware
app.use(
    cors({
        origin(origin, callback) {
            if (!origin || allowedOrigins.includes(origin)) {
                return callback(null, true);
            }
            return callback(new Error("Origin not allowed by CORS"));
        },
        credentials: true
    })
);
app.use(morgan(morganFormat));
app.use(express.json());

// Health endpoint
app.get("/", (req, res) => {
    res.status(200).json({
        application: "Lazarus",
        message: "Monitoring server is running",
        status: "UP"
    });
});

// Existing probe routes (preserved)
app.use("/api/ping", pingRoutes);
app.use("/api/monitor", legacyMonitorRoutes);

// Auth, Monitor & Incident APIs
app.use("/api/auth", authRoutes);
app.use("/api/monitors", monitorRoutes);
app.use("/api/incidents", incidentRoutes);
app.use("/api/issues", issueRoutes);
app.use("/api/integrations", integrationRoutes);
app.use("/api/deploys", deployRoutes);

// 404 fallback
app.use((req, res) => {
    res.status(404).json({
        success: false,
        code: "NOT_FOUND",
        message: "Route not found"
    });
});

// Global error handler (e.g., malformed JSON body)
app.use((err, req, res, _next) => {
    if (err.type === "entity.parse.failed") {
        return res.status(400).json({
            success: false,
            code: "INVALID_JSON",
            message: "Malformed JSON request body"
        });
    }

    console.error("Unhandled application error:", err);
    return res.status(500).json({
        success: false,
        code: "INTERNAL_ERROR",
        message: "Internal server error"
    });
});

module.exports = app;

