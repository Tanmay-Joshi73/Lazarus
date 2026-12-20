const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");

process.env.MONGODB_URI = process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/lazarus-monitor-test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key";
process.env.JWT_EXPIRES_IN = "1d";

const app = require("../src/app");
const { connectDatabase, disconnectDatabase } = require("../src/config/database");
const User = require("../src/models/user.model");
const { Monitor } = require("../src/models/monitor.model");
const { Incident } = require("../src/models/incident.model");
const { executeProbeForMonitor } = require("../src/services/monitor.service");

let server;
let baseUrl;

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
    await connectDatabase(process.env.MONGODB_URI);
    await Promise.all([
        User.syncIndexes(),
        Monitor.syncIndexes(),
        Incident.syncIndexes()
    ]);
    await Promise.all([
        User.deleteMany({}),
        Monitor.deleteMany({}),
        Incident.deleteMany({})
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
    if (server) {
        await new Promise((resolve) => server.close(resolve));
    }
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
});

test("User model hashes password once and never exposes it", async () => {
    const user = await User.create({
        name: "Model Test",
        email: "ModelTest@Example.com",
        password: "superSecretPassword123"
    });

    assert.equal(user.email, "modeltest@example.com");
    const json = user.toJSON();
    assert.equal(json.password, undefined);

    const withPassword = await User.findById(user._id).select("+password");
    const originalHash = withPassword.password;
    assert.notEqual(originalHash, "superSecretPassword123");

    // Updating non-password field must not re-hash password
    withPassword.name = "Updated Name";
    await withPassword.save();

    const reloaded = await User.findById(user._id).select("+password");
    assert.equal(reloaded.password, originalHash);

    await User.deleteOne({ _id: user._id });
});

test("Incident partial unique index prevents duplicate OPEN incidents", async () => {
    const fakeMonitorId = new mongoose.Types.ObjectId();

    const inc1 = await Incident.create({
        monitorId: fakeMonitorId,
        status: "OPEN",
        cause: "Timeout"
    });

    await assert.rejects(
        () =>
            Incident.create({
                monitorId: fakeMonitorId,
                status: "OPEN",
                cause: "Duplicate open"
            }),
        (err) => err.code === 11000
    );

    // Resolving first incident allows a new OPEN incident later
    inc1.status = "RESOLVED";
    inc1.resolvedAt = new Date();
    inc1.duration = 1000;
    await inc1.save();

    const inc2 = await Incident.create({
        monitorId: fakeMonitorId,
        status: "OPEN",
        cause: "Second outage"
    });
    assert.equal(inc2.status, "OPEN");

    await Incident.deleteMany({ monitorId: fakeMonitorId });
});

test("Auth flow: register, duplicate check, login, JWT middleware", async () => {
    const reg = await request("/api/auth/register", {
        method: "POST",
        body: {
            name: "Tanmay",
            email: "tanmay@example.com",
            password: "securePassword123"
        }
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.data.success, true);
    assert.ok(reg.data.data.token);
    assert.equal(reg.data.data.user.email, "tanmay@example.com");
    assert.equal(reg.data.data.user.password, undefined);

    // Duplicate email
    const dup = await request("/api/auth/register", {
        method: "POST",
        body: {
            name: "Tanmay 2",
            email: "tanmay@example.com",
            password: "securePassword123"
        }
    });
    assert.equal(dup.status, 409);

    // Wrong password
    const badLogin = await request("/api/auth/login", {
        method: "POST",
        body: {
            email: "tanmay@example.com",
            password: "wrongPassword"
        }
    });
    assert.equal(badLogin.status, 401);

    // Valid login
    const login = await request("/api/auth/login", {
        method: "POST",
        body: {
            email: "tanmay@example.com",
            password: "securePassword123"
        }
    });
    assert.equal(login.status, 200);
    const token = login.data.data.token;

    // Protected route without token
    const noAuth = await request("/api/auth/me");
    assert.equal(noAuth.status, 401);

    // Protected route with expired token
    const expiredToken = jwt.sign(
        { userId: reg.data.data.user.id },
        process.env.JWT_SECRET,
        { expiresIn: -10 }
    );
    const expiredRes = await request("/api/auth/me", { token: expiredToken });
    assert.equal(expiredRes.status, 401);

    // Protected route with valid token
    const me = await request("/api/auth/me", { token });
    assert.equal(me.status, 200);
    assert.equal(me.data.data.user.email, "tanmay@example.com");
});

test("Monitor CRUD, SSRF protection, probe/incident lifecycle, and cross-user isolation", async () => {
    // Login User A
    const loginA = await request("/api/auth/login", {
        method: "POST",
        body: {
            email: "tanmay@example.com",
            password: "securePassword123"
        }
    });
    const tokenA = loginA.data.data.token;

    // Register User B
    const regB = await request("/api/auth/register", {
        method: "POST",
        body: {
            name: "Other User",
            email: "other@example.com",
            password: "otherPassword123"
        }
    });
    const tokenB = regB.data.data.token;

    // SSRF protection: localhost blocked
    const ssrfRes = await request("/api/monitors", {
        method: "POST",
        token: tokenA,
        body: {
            name: "Local SSRF",
            url: "http://localhost:8080/secret"
        }
    });
    assert.equal(ssrfRes.status, 400);
    assert.equal(ssrfRes.data.code, "BLOCKED_HOSTNAME");

    // Create Monitor for User A (unreachable in sandbox -> initial probe fails -> DOWN + OPEN incident)
    const createRes = await request("/api/monitors", {
        method: "POST",
        token: tokenA,
        body: {
            name: "Production API",
            url: "https://example.invalid/health",
            method: "GET",
            interval: 60,
            timeout: 5000,
            expectedStatusCodes: [200, 201]
        }
    });
    assert.equal(createRes.status, 201);
    const monitorId = createRes.data.data.monitor._id;
    assert.equal(createRes.data.data.monitor.currentStatus, "DOWN");
    assert.ok(createRes.data.data.monitor.lastCheckedAt);

    // Repeated failure should NOT create a duplicate OPEN incident
    const monitorDoc = await Monitor.findById(monitorId);
    await executeProbeForMonitor(monitorDoc);
    const openCountAfterSecondFail = await Incident.countDocuments({
        monitorId,
        status: "OPEN"
    });
    assert.equal(openCountAfterSecondFail, 1);

    // List monitors for User A
    const listA = await request("/api/monitors?page=1&limit=10", { token: tokenA });
    assert.equal(listA.status, 200);
    assert.equal(listA.data.data.length, 1);
    assert.equal(listA.data.data[0].openIncidentCount, 1);

    // Get monitor details for User A
    const detailA = await request(`/api/monitors/${monitorId}`, { token: tokenA });
    assert.equal(detailA.status, 200);
    assert.equal(detailA.data.data.incidents.total, 1);
    assert.equal(detailA.data.data.incidents.open, 1);
    assert.equal(detailA.data.data.incidents.resolved, 0);

    // Get monitor incidents for User A
    const monIncA = await request(`/api/monitors/${monitorId}/incidents`, { token: tokenA });
    assert.equal(monIncA.status, 200);
    assert.equal(monIncA.data.data.length, 1);

    // Get all user incidents for User A
    const allIncA = await request("/api/incidents", { token: tokenA });
    assert.equal(allIncA.status, 200);
    assert.equal(allIncA.data.data.length, 1);
    assert.equal(allIncA.data.data[0].monitorName, "Production API");

    // Cross-user isolation: User B cannot access User A's monitor or incidents
    const detailB = await request(`/api/monitors/${monitorId}`, { token: tokenB });
    assert.equal(detailB.status, 404);

    const patchB = await request(`/api/monitors/${monitorId}`, {
        method: "PATCH",
        token: tokenB,
        body: { name: "Hijacked" }
    });
    assert.equal(patchB.status, 404);

    const deleteB = await request(`/api/monitors/${monitorId}`, {
        method: "DELETE",
        token: tokenB
    });
    assert.equal(deleteB.status, 404);

    const monIncB = await request(`/api/monitors/${monitorId}/incidents`, { token: tokenB });
    assert.equal(monIncB.status, 404);

    const allIncB = await request("/api/incidents", { token: tokenB });
    assert.equal(allIncB.status, 200);
    assert.equal(allIncB.data.data.length, 0);

    // Update monitor for User A (and verify userId cannot be changed)
    const patchA = await request(`/api/monitors/${monitorId}`, {
        method: "PATCH",
        token: tokenA,
        body: {
            name: "Production API v2",
            interval: 120,
            userId: regB.data.data.user.id
        }
    });
    assert.equal(patchA.status, 200);
    assert.equal(patchA.data.data.name, "Production API v2");
    assert.equal(patchA.data.data.interval, 120);
    assert.notEqual(patchA.data.data.userId, regB.data.data.user.id);

    // Simulate recovery via executeProbeForMonitor (probe transitions to UP -> resolves OPEN incident with duration)
    const probeServiceModule = require("../service/monitor.service");
    const originalProbeUrl = probeServiceModule.probeUrl;
    probeServiceModule.probeUrl = async () => ({
        success: true,
        status: 200,
        statusText: "OK",
        responseTime: 42,
        outcome: "success",
        redirects: 0,
        error: null
    });

    const recoveryResult = await executeProbeForMonitor(monitorDoc);
    assert.equal(recoveryResult.monitor.currentStatus, "UP");
    assert.equal(recoveryResult.monitor.lastResponseTime, 42);

    const openAfterRecovery = await Incident.countDocuments({ monitorId, status: "OPEN" });
    assert.equal(openAfterRecovery, 0);

    const resolvedIncidents = await Incident.find({ monitorId, status: "RESOLVED" });
    assert.equal(resolvedIncidents.length, 1);
    assert.ok(resolvedIncidents[0].resolvedAt instanceof Date);
    assert.equal(typeof resolvedIncidents[0].duration, "number");
    assert.ok(resolvedIncidents[0].duration >= 0);

    probeServiceModule.probeUrl = originalProbeUrl;

    // Delete monitor for User A -> cascades to incidents
    const delA = await request(`/api/monitors/${monitorId}`, {
        method: "DELETE",
        token: tokenA
    });
    assert.equal(delA.status, 200);

    const remainingIncidents = await Incident.countDocuments({ monitorId });
    assert.equal(remainingIncidents, 0);
});
