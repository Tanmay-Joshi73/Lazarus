const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const mongoose = require("mongoose");

const DB_URI =
    process.env.MONGODB_URI_DIAG_TEST ||
    "mongodb://127.0.0.1:27017/lazarus-monitor-diag-test";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key";
process.env.JWT_EXPIRES_IN = "1d";

const app = require("../src/app");
const { connectDatabase, disconnectDatabase } = require("../src/config/database");
const User = require("../src/models/user.model");
const { Monitor } = require("../src/models/monitor.model");
const { ProbeCheck } = require("../src/models/probeCheck.model");
const { Incident } = require("../src/models/incident.model");
const { IncidentDiagnostic } = require("../src/models/incidentDiagnostic.model");
const probeService = require("../service/monitor.service");
const { executeProbeForMonitor } = require("../src/services/monitor.service");
const { buildDiagnosticReport } = require("../src/services/diagnosticEngine.service");
const { analyzeResponseTimes } = require("../src/services/responseTimeIntelligence.service");

let server;
let baseUrl;
const originalProbeUrl = probeService.probeUrl;

const request = async (path, { method = "GET", token, body } = {}) => {
    const headers = { "Content-Type": "application/json" };
    if (token) {
        headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined
    });

    const data = await res.json();
    return { status: res.status, data };
};

test.before(async () => {
    await connectDatabase(DB_URI);
    await Promise.all([
        User.syncIndexes(),
        Monitor.syncIndexes(),
        ProbeCheck.syncIndexes(),
        Incident.syncIndexes(),
        IncidentDiagnostic.syncIndexes()
    ]);
    await Promise.all([
        User.deleteMany({}),
        Monitor.deleteMany({}),
        ProbeCheck.deleteMany({}),
        Incident.deleteMany({}),
        IncidentDiagnostic.deleteMany({})
    ]);

    await new Promise((resolve) => {
        server = http.createServer(app);
        server.listen(0, "127.0.0.1", () => {
            const { port } = server.address();
            baseUrl = `http://127.0.0.1:${port}`;
            resolve();
        });
    });
});

test.after(async () => {
    probeService.probeUrl = originalProbeUrl;
    if (server) {
        await new Promise((resolve) => server.close(resolve));
    }
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
});

test("DiagnosticEngine rules: DNS, SSL, HTTP 503 vs suspension, payment, timeouts, intermittent, latency, insufficient/unknown", () => {
    const monitor = { name: "Diag Site", url: "https://diag.example.com" };

    // 1. DNS resolution failure
    const d1 = buildDiagnosticReport({
        monitor,
        chronologicalChecks: [
            { status: "DOWN", failureCategory: "DNS", failureCode: "DNS_NOT_FOUND", failureMessage: "NXDOMAIN", severity: "HIGH", confidence: "HIGH", checkedAt: new Date() }
        ]
    });
    assert.equal(d1.category, "DNS");
    assert.equal(d1.code, "DNS_NOT_FOUND");
    assert.ok(d1.recommendations.some((r) => r.toLowerCase().includes("dns")));

    // 2. Temporary DNS failure
    const d2 = buildDiagnosticReport({
        monitor,
        chronologicalChecks: [
            { status: "DOWN", failureCategory: "DNS", failureCode: "DNS_TIMEOUT", failureMessage: "DNS timeout", severity: "MEDIUM", confidence: "HIGH", checkedAt: new Date() }
        ]
    });
    assert.equal(d2.code, "DNS_TIMEOUT");

    // 3. SSL certificate expiration
    const d3 = buildDiagnosticReport({
        monitor,
        chronologicalChecks: [
            { status: "DOWN", failureCategory: "SSL", failureCode: "SSL_EXPIRED", failureMessage: "SSL expired", severity: "CRITICAL", confidence: "HIGH", checkedAt: new Date() }
        ]
    });
    assert.equal(d3.category, "SSL");
    assert.equal(d3.code, "SSL_EXPIRED");
    assert.ok(d3.recommendations.some((r) => r.toLowerCase().includes("renew")));

    // 4. HTTP 503 without hosting suspension evidence -> SERVICE_UNAVAILABLE
    const d4 = buildDiagnosticReport({
        monitor,
        chronologicalChecks: [
            { status: "DOWN", httpStatusCode: 503, failureCategory: "HTTP", failureCode: "SERVICE_UNAVAILABLE", failureMessage: "Service unavailable", severity: "HIGH", confidence: "HIGH", checkedAt: new Date() }
        ]
    });
    assert.equal(d4.category, "HTTP");
    assert.equal(d4.code, "SERVICE_UNAVAILABLE");

    // 5. Hosting suspension page
    const d5 = buildDiagnosticReport({
        monitor,
        chronologicalChecks: [
            { status: "DOWN", httpStatusCode: 503, failureCategory: "HOSTING", failureCode: "HOSTING_SUSPENDED", failureMessage: "Hosting suspended", severity: "CRITICAL", confidence: "HIGH", checkedAt: new Date() }
        ]
    });
    assert.equal(d5.category, "HOSTING");
    assert.equal(d5.code, "HOSTING_SUSPENDED");

    // 6. Payment-related hosting suspension
    const d6 = buildDiagnosticReport({
        monitor,
        chronologicalChecks: [
            { status: "DOWN", httpStatusCode: 402, failureCategory: "HOSTING", failureCode: "PAYMENT_REQUIRED", failureMessage: "Payment required", severity: "HIGH", confidence: "HIGH", checkedAt: new Date() }
        ]
    });
    assert.equal(d6.code, "PAYMENT_REQUIRED");

    // 7 & 9. Repeated connection timeouts (5 consecutive) -> PERSISTENT_CONNECTION_TIMEOUT (CRITICAL, 0.95)
    const d9 = buildDiagnosticReport({
        monitor,
        chronologicalChecks: Array.from({ length: 5 }, () => ({
            status: "DOWN",
            httpStatusCode: null,
            failureCategory: "NETWORK",
            failureCode: "TIMEOUT",
            failureMessage: "Timed out",
            severity: "MEDIUM",
            confidence: "HIGH",
            checkedAt: new Date()
        }))
    });
    assert.equal(d9.code, "PERSISTENT_CONNECTION_TIMEOUT");
    assert.equal(d9.severity, "CRITICAL");
    assert.equal(d9.confidence, 0.95);
    assert.ok(d9.patterns.includes("PERSISTENT_FAILURE"));

    // 8. Connection refused
    const d8 = buildDiagnosticReport({
        monitor,
        chronologicalChecks: [
            { status: "DOWN", failureCategory: "NETWORK", failureCode: "CONNECTION_REFUSED", failureMessage: "Connection refused", severity: "HIGH", confidence: "HIGH", checkedAt: new Date() }
        ]
    });
    assert.equal(d8.code, "CONNECTION_REFUSED");

    // 10. Intermittent UP/DOWN transitions
    const d10 = buildDiagnosticReport({
        monitor,
        chronologicalChecks: [
            { status: "UP", responseTime: 100, checkedAt: new Date() },
            { status: "DOWN", failureCategory: "NETWORK", failureCode: "TIMEOUT", checkedAt: new Date() },
            { status: "UP", responseTime: 110, checkedAt: new Date() },
            { status: "DOWN", failureCategory: "NETWORK", failureCode: "TIMEOUT", checkedAt: new Date() }
        ]
    });
    assert.equal(d10.code, "INTERMITTENT_CONNECTIVITY");
    assert.ok(d10.patterns.includes("INTERMITTENT_FAILURE"));

    // 11. Gradually increasing response times -> PERFORMANCE_DEGRADATION
    const d11 = buildDiagnosticReport({
        monitor,
        chronologicalChecks: [
            { status: "UP", responseTime: 100, checkedAt: new Date() },
            { status: "UP", responseTime: 120, checkedAt: new Date() },
            { status: "UP", responseTime: 110, checkedAt: new Date() },
            { status: "UP", responseTime: 130, checkedAt: new Date() },
            { status: "UP", responseTime: 125, checkedAt: new Date() },
            { status: "UP", responseTime: 850, checkedAt: new Date() },
            { status: "UP", responseTime: 1200, checkedAt: new Date() },
            { status: "UP", responseTime: 1800, checkedAt: new Date() },
            { status: "UP", responseTime: 2200, checkedAt: new Date() }
        ]
    });
    assert.equal(d11.category, "PERFORMANCE");
    assert.equal(d11.code, "PERFORMANCE_DEGRADATION");

    // 12. Sudden latency spike
    const spikePerf = analyzeResponseTimes([
        { responseTime: 100 },
        { responseTime: 105 },
        { responseTime: 95 },
        { responseTime: 110 },
        { responseTime: 100 },
        { responseTime: 1500 }
    ]);
    assert.equal(spikePerf.hasSuddenSpike, true);

    // 13. Recurring incidents with same failure category
    const d13 = buildDiagnosticReport({
        monitor,
        chronologicalChecks: [
            { status: "DOWN", failureCategory: "DNS", failureCode: "DNS_NOT_FOUND", failureMessage: "NXDOMAIN", severity: "HIGH", confidence: "HIGH", checkedAt: new Date() }
        ],
        pastIncidents: [{ failureCategory: "DNS" }, { failureCategory: "DNS" }]
    });
    assert.equal(d13.similarPastIncidentsCount, 2);
    assert.ok(d13.patterns.includes("RECURRING_FAILURE"));

    // 14 & 15. Insufficient historical data / Unknown failure cause
    const d14 = buildDiagnosticReport({ monitor, chronologicalChecks: [] });
    assert.equal(d14.code, "INSUFFICIENT_EVIDENCE");

    const d15 = buildDiagnosticReport({
        monitor,
        chronologicalChecks: [{ status: "DOWN", checkedAt: new Date() }]
    });
    assert.equal(d15.code, "INSUFFICIENT_EVIDENCE");
});

test("IncidentDiagnostic persistence and API endpoints work end-to-end", async () => {
    const reg = await request("/api/auth/register", {
        method: "POST",
        body: { name: "Diag User", email: "diag.api@example.com", password: "password123" }
    });
    const token = reg.data.data.token;

    probeService.probeUrl = async () => ({
        success: false,
        status: null,
        statusText: null,
        responseTime: 10000,
        outcome: "timeout",
        redirects: 0,
        headers: {},
        bodySnippet: "",
        errorCodes: [],
        error: "Request timed out"
    });

    const createRes = await request("/api/monitors", {
        method: "POST",
        token,
        body: { name: "Timeout API", url: "https://timeout-diag.example.com" }
    });
    const monitorId = createRes.data.data.monitor._id;

    // 2 more timeouts -> hits 3-failure milestone, updates existing IncidentDiagnostic (still 1 doc)
    let mon = await Monitor.findById(monitorId);
    mon = (await executeProbeForMonitor(mon)).monitor;
    await executeProbeForMonitor(mon);

    const diagCount = await IncidentDiagnostic.countDocuments({ monitorId });
    assert.equal(diagCount, 1);

    const monDiagRes = await request(`/api/monitors/${monitorId}/diagnostics`, { token });
    assert.equal(monDiagRes.status, 200);
    assert.equal(monDiagRes.data.data.diagnosticReport.code, "PERSISTENT_CONNECTION_TIMEOUT");

    const incident = await Incident.findOne({ monitorId });
    const incDiagRes = await request(`/api/incidents/${incident._id}/diagnostic`, { token });
    assert.equal(incDiagRes.status, 200);
    assert.equal(incDiagRes.data.data.code, "PERSISTENT_CONNECTION_TIMEOUT");
});

