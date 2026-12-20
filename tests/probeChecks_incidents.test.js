const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const mongoose = require("mongoose");

const DB_URI =
    process.env.MONGODB_URI_PROBE_TEST ||
    (process.env.MONGODB_URI
        ? `${process.env.MONGODB_URI}_probe_test`
        : "mongodb://127.0.0.1:27017/lazarus-monitor-probe-test");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key";
process.env.JWT_EXPIRES_IN = "1d";

const app = require("../src/app");
const { connectDatabase, disconnectDatabase } = require("../src/config/database");
const User = require("../src/models/user.model");
const { Monitor } = require("../src/models/monitor.model");
const { Incident } = require("../src/models/incident.model");
const { ProbeCheck } = require("../src/models/probeCheck.model");
const probeService = require("../service/monitor.service");
const { executeProbeForMonitor } = require("../src/services/monitor.service");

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
        Incident.syncIndexes(),
        ProbeCheck.syncIndexes()
    ]);
    await Promise.all([
        User.deleteMany({}),
        Monitor.deleteMany({}),
        Incident.deleteMany({}),
        ProbeCheck.deleteMany({})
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

test("ProbeChecks & Incident lifecycle: PENDING->UP, UP->DOWN, DOWN->DOWN, DOWN->UP, and second outage", async () => {
    const userA = await User.create({
        name: "Alice",
        email: "alice@example.com",
        password: "password123"
    });

    const monitor = await Monitor.create({
        userId: userA._id,
        name: "Lifecycle API",
        url: "https://lifecycle.example.com/health",
        expectedStatusCodes: [200]
    });

    // 1. PENDING -> UP: creates 1 ProbeCheck, updates Monitor, creates 0 incidents
    probeService.probeUrl = async () => ({
        success: true,
        status: 200,
        statusText: "OK",
        responseTime: 55,
        outcome: "success",
        redirects: 0,
        error: null
    });

    const r1 = await executeProbeForMonitor(monitor);
    assert.equal(r1.monitor.currentStatus, "UP");
    assert.equal(r1.probeCheck.status, "UP");
    assert.equal(r1.probeCheck.httpStatusCode, 200);
    assert.equal(r1.probeCheck.responseTime, 55);
    assert.equal(r1.probeCheck.errorType, null);
    assert.equal(await Incident.countDocuments({ monitorId: monitor._id }), 0);

    // 2. UP -> UP (with 201 when expected is [200] => treated as DOWN!)
    // First test UP -> UP with 200: creates 2nd ProbeCheck, still 0 incidents
    const r2 = await executeProbeForMonitor(r1.monitor);
    assert.equal(r2.monitor.currentStatus, "UP");
    assert.equal(await ProbeCheck.countDocuments({ monitorId: monitor._id }), 2);
    assert.equal(await Incident.countDocuments({ monitorId: monitor._id }), 0);

    // 3. UP -> DOWN (HTTP 201 when expected [200]): creates ProbeCheck (DOWN, wrong_status) + 1 OPEN incident
    probeService.probeUrl = async () => ({
        success: true,
        status: 201,
        statusText: "Created",
        responseTime: 70,
        outcome: "success",
        redirects: 0,
        error: null
    });

    const r3 = await executeProbeForMonitor(r2.monitor);
    assert.equal(r3.monitor.currentStatus, "DOWN");
    assert.equal(r3.probeCheck.status, "DOWN");
    assert.equal(r3.probeCheck.httpStatusCode, 201);
    assert.equal(r3.probeCheck.errorType, "wrong_status");
    assert.equal(await Incident.countDocuments({ monitorId: monitor._id, status: "OPEN" }), 1);

    // 4. DOWN -> DOWN (timeout): creates 4th ProbeCheck, does NOT create another incident
    probeService.probeUrl = async () => ({
        success: false,
        status: null,
        statusText: null,
        responseTime: 10000,
        outcome: "timeout",
        redirects: 0,
        error: "The operation was aborted due to timeout"
    });

    const r4 = await executeProbeForMonitor(r3.monitor);
    assert.equal(r4.monitor.currentStatus, "DOWN");
    assert.equal(r4.probeCheck.errorType, "timeout");
    assert.equal(r4.probeCheck.httpStatusCode, null);
    assert.equal(await ProbeCheck.countDocuments({ monitorId: monitor._id }), 4);
    assert.equal(await Incident.countDocuments({ monitorId: monitor._id }), 1);

    // 5. DOWN -> UP: creates 5th ProbeCheck, resolves OPEN incident with duration
    probeService.probeUrl = async () => ({
        success: true,
        status: 200,
        statusText: "OK",
        responseTime: 40,
        outcome: "success",
        redirects: 0,
        error: null
    });

    const r5 = await executeProbeForMonitor(r4.monitor);
    assert.equal(r5.monitor.currentStatus, "UP");
    assert.equal(await ProbeCheck.countDocuments({ monitorId: monitor._id }), 5);
    assert.equal(await Incident.countDocuments({ monitorId: monitor._id, status: "OPEN" }), 0);

    const resolvedIncidents = await Incident.find({ monitorId: monitor._id, status: "RESOLVED" });
    assert.equal(resolvedIncidents.length, 1);
    assert.ok(resolvedIncidents[0].resolvedAt instanceof Date);
    assert.equal(
        resolvedIncidents[0].duration,
        resolvedIncidents[0].resolvedAt.getTime() - resolvedIncidents[0].startedAt.getTime()
    );

    // 6. Second independent downtime creates a second historical incident
    probeService.probeUrl = async () => ({
        success: false,
        status: null,
        statusText: null,
        responseTime: 15,
        outcome: "dns_error",
        redirects: 0,
        error: "getaddrinfo ENOTFOUND"
    });

    const r6 = await executeProbeForMonitor(r5.monitor);
    assert.equal(r6.monitor.currentStatus, "DOWN");
    assert.equal(await Incident.countDocuments({ monitorId: monitor._id }), 2);
    assert.equal(await Incident.countDocuments({ monitorId: monitor._id, status: "OPEN" }), 1);
    assert.equal(await Incident.countDocuments({ monitorId: monitor._id, status: "RESOLVED" }), 1);

    // Verify historical ProbeChecks were never overwritten (6 distinct documents)
    const allChecks = await ProbeCheck.find({ monitorId: monitor._id }).sort({ checkedAt: 1 });
    assert.equal(allChecks.length, 6);
    assert.deepEqual(
        allChecks.map((c) => c.status),
        ["UP", "UP", "DOWN", "DOWN", "UP", "DOWN"]
    );
});

test("PENDING -> DOWN and concurrent failures do not create duplicate OPEN incidents", async () => {
    const user = await User.create({
        name: "Concurrency User",
        email: "concurrent@example.com",
        password: "password123"
    });

    const monitor = await Monitor.create({
        userId: user._id,
        name: "Concurrent Monitor",
        url: "https://concurrent.example.com/health"
    });

    probeService.probeUrl = async () => ({
        success: false,
        status: null,
        statusText: null,
        responseTime: 25,
        outcome: "refused",
        redirects: 0,
        error: "connect ECONNREFUSED"
    });

    // Fire 5 concurrent probe executions on a PENDING monitor
    await Promise.all([
        executeProbeForMonitor(monitor),
        executeProbeForMonitor(monitor),
        executeProbeForMonitor(monitor),
        executeProbeForMonitor(monitor),
        executeProbeForMonitor(monitor)
    ]);

    const checkCount = await ProbeCheck.countDocuments({ monitorId: monitor._id });
    assert.equal(checkCount, 5);

    const openIncidentCount = await Incident.countDocuments({
        monitorId: monitor._id,
        status: "OPEN"
    });
    assert.equal(openIncidentCount, 1);
});

test("ProbeCheck & Incident APIs: pagination, date range, latest, summary, and authorization", async () => {
    const regA = await request("/api/auth/register", {
        method: "POST",
        body: {
            name: "User A",
            email: "usera.api@example.com",
            password: "password123"
        }
    });
    const tokenA = regA.data.data.token;

    const regB = await request("/api/auth/register", {
        method: "POST",
        body: {
            name: "User B",
            email: "userb.api@example.com",
            password: "password123"
        }
    });
    const tokenB = regB.data.data.token;

    probeService.probeUrl = async () => ({
        success: false,
        status: 503,
        statusText: "Service Unavailable",
        responseTime: 110,
        outcome: "wrong_status",
        redirects: 0,
        error: null
    });

    const createRes = await request("/api/monitors", {
        method: "POST",
        token: tokenA,
        body: {
            name: "API Target",
            url: "https://api-target.example.com/health"
        }
    });
    assert.equal(createRes.status, 201);
    const monitorId = createRes.data.data.monitor._id;

    // Trigger recovery probe
    const monitorDoc = await Monitor.findById(monitorId);
    probeService.probeUrl = async () => ({
        success: true,
        status: 200,
        statusText: "OK",
        responseTime: 45,
        outcome: "success",
        redirects: 0,
        error: null
    });
    await executeProbeForMonitor(monitorDoc);

    // User A: GET /api/monitors/:id/probe-checks
    const checksRes = await request(`/api/monitors/${monitorId}/probe-checks?page=1&limit=10`, {
        token: tokenA
    });
    assert.equal(checksRes.status, 200);
    assert.equal(checksRes.data.data.length, 2);
    assert.equal(checksRes.data.data[0].status, "UP");
    assert.equal(checksRes.data.data[1].status, "DOWN");

    // Date range filter (future range -> 0 results)
    const futureFrom = new Date(Date.now() + 60000).toISOString();
    const emptyRangeRes = await request(
        `/api/monitors/${monitorId}/probe-checks?from=${encodeURIComponent(futureFrom)}`,
        { token: tokenA }
    );
    assert.equal(emptyRangeRes.status, 200);
    assert.equal(emptyRangeRes.data.data.length, 0);

    // Invalid date range -> 400
    const badDateRes = await request(
        `/api/monitors/${monitorId}/probe-checks?from=not-a-date`,
        { token: tokenA }
    );
    assert.equal(badDateRes.status, 400);

    // User A: GET /api/monitors/:id/probe-checks/latest
    const latestRes = await request(`/api/monitors/${monitorId}/probe-checks/latest`, {
        token: tokenA
    });
    assert.equal(latestRes.status, 200);
    assert.equal(latestRes.data.data.status, "UP");
    assert.equal(latestRes.data.data.responseTime, 45);

    // User A: GET /api/monitors/:id/incidents
    const incListRes = await request(`/api/monitors/${monitorId}/incidents`, {
        token: tokenA
    });
    assert.equal(incListRes.status, 200);
    assert.equal(incListRes.data.data.length, 1);
    const incidentId = incListRes.data.data[0].id;

    // User A: GET /api/incidents/:incidentId
    const incDetailRes = await request(`/api/incidents/${incidentId}`, { token: tokenA });
    assert.equal(incDetailRes.status, 200);
    assert.equal(incDetailRes.data.data.id, incidentId);
    assert.equal(incDetailRes.data.data.status, "RESOLVED");

    // User A: GET /api/monitors/:id/incidents/summary
    const summaryRes = await request(`/api/monitors/${monitorId}/incidents/summary`, {
        token: tokenA
    });
    assert.equal(summaryRes.status, 200);
    assert.equal(summaryRes.data.data.totalIncidents, 1);
    assert.equal(summaryRes.data.data.openIncidents, 0);
    assert.equal(summaryRes.data.data.resolvedIncidents, 1);
    assert.equal(typeof summaryRes.data.data.totalDowntimeMs, "number");
    assert.equal(typeof summaryRes.data.data.averageDurationMs, "number");

    // User B cannot access User A's probe checks, latest check, or incidents
    const bChecks = await request(`/api/monitors/${monitorId}/probe-checks`, { token: tokenB });
    assert.equal(bChecks.status, 404);

    const bLatest = await request(`/api/monitors/${monitorId}/probe-checks/latest`, {
        token: tokenB
    });
    assert.equal(bLatest.status, 404);

    const bIncDetail = await request(`/api/incidents/${incidentId}`, { token: tokenB });
    assert.equal(bIncDetail.status, 404);

    const bSummary = await request(`/api/monitors/${monitorId}/incidents/summary`, {
        token: tokenB
    });
    assert.equal(bSummary.status, 404);

    // Invalid MongoDB ObjectIds return 400
    const badMonitorIdRes = await request("/api/monitors/invalid-id/probe-checks", {
        token: tokenA
    });
    assert.equal(badMonitorIdRes.status, 400);

    const badIncidentIdRes = await request("/api/incidents/invalid-id", { token: tokenA });
    assert.equal(badIncidentIdRes.status, 400);
});

