const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const mongoose = require("mongoose");

const DB_URI =
    process.env.MONGODB_URI_ANALYTICS_TEST ||
    "mongodb://127.0.0.1:27017/lazarus-monitor-analytics-test";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key";
process.env.JWT_EXPIRES_IN = "1d";

const app = require("../src/app");
const { connectDatabase, disconnectDatabase } = require("../src/config/database");
const User = require("../src/models/user.model");
const { Monitor } = require("../src/models/monitor.model");
const { ProbeCheck } = require("../src/models/probeCheck.model");
const { Incident } = require("../src/models/incident.model");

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
    await connectDatabase(DB_URI);
    await Promise.all([
        User.syncIndexes(),
        Monitor.syncIndexes(),
        ProbeCheck.syncIndexes(),
        Incident.syncIndexes()
    ]);
    await Promise.all([
        User.deleteMany({}),
        Monitor.deleteMany({}),
        ProbeCheck.deleteMany({}),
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

test("Analytics handles empty monitor, null response times, invalid IDs, and cross-user isolation", async () => {
    const regA = await request("/api/auth/register", {
        method: "POST",
        body: { name: "Analytics A", email: "analytics.a@example.com", password: "password123" }
    });
    const tokenA = regA.data.data.token;

    const regB = await request("/api/auth/register", {
        method: "POST",
        body: { name: "Analytics B", email: "analytics.b@example.com", password: "password123" }
    });
    const tokenB = regB.data.data.token;

    const emptyMonitor = await Monitor.create({
        userId: regA.data.data.user.id,
        name: "Empty Monitor",
        url: "https://empty.example.com"
    });

    // 1. Monitor with no historical checks
    const emptySummary = await request(`/api/monitors/${emptyMonitor._id}/analytics/summary?range=24h`, {
        token: tokenA
    });
    assert.equal(emptySummary.status, 200);
    assert.equal(emptySummary.data.data.totalChecks, 0);
    assert.equal(emptySummary.data.data.uptimePercentage, null);
    assert.equal(emptySummary.data.data.averageResponseTime, null);

    const emptyTs = await request(`/api/monitors/${emptyMonitor._id}/analytics/response-time?range=24h`, {
        token: tokenA
    });
    assert.equal(emptyTs.status, 200);
    assert.deepEqual(emptyTs.data.data.points, []);

    const emptyDist = await request(
        `/api/monitors/${emptyMonitor._id}/analytics/latency-distribution?range=24h`,
        { token: tokenA }
    );
    assert.equal(emptyDist.status, 200);
    assert.equal(emptyDist.data.data.totalMeasured, 0);
    assert.equal(emptyDist.data.data.distribution.length, 5);

    // 6. Monitor with only failed checks & null response times
    const failedMonitor = await Monitor.create({
        userId: regA.data.data.user.id,
        name: "Failed Null Monitor",
        url: "https://failed.example.com"
    });

    await ProbeCheck.create([
        {
            monitorId: failedMonitor._id,
            status: "DOWN",
            responseTime: null,
            failureCategory: "NETWORK",
            failureCode: "TIMEOUT",
            checkedAt: new Date(Date.now() - 5 * 60 * 1000)
        },
        {
            monitorId: failedMonitor._id,
            status: "DOWN",
            responseTime: null,
            failureCategory: "NETWORK",
            failureCode: "TIMEOUT",
            checkedAt: new Date(Date.now() - 2 * 60 * 1000)
        }
    ]);

    const failedSummary = await request(`/api/monitors/${failedMonitor._id}/analytics/summary?range=1h`, {
        token: tokenA
    });
    assert.equal(failedSummary.status, 200);
    assert.equal(failedSummary.data.data.totalChecks, 2);
    assert.equal(failedSummary.data.data.successfulChecks, 0);
    assert.equal(failedSummary.data.data.failedChecks, 2);
    assert.equal(failedSummary.data.data.uptimePercentage, 0);
    assert.equal(failedSummary.data.data.averageResponseTime, null);

    // 8. Invalid monitor ID
    const badId = await request("/api/monitors/not-valid-id/analytics/summary", { token: tokenA });
    assert.equal(badId.status, 400);

    // 9. Monitor belonging to another user
    const otherUser = await request(`/api/monitors/${emptyMonitor._id}/analytics/summary`, {
        token: tokenB
    });
    assert.equal(otherUser.status, 404);
});

test("Analytics computes accurate buckets, P95/P99, latency distribution, availability, and incidents", async () => {
    const user = await User.create({
        name: "Metrics User",
        email: "metrics@example.com",
        password: "password123"
    });
    const login = await request("/api/auth/login", {
        method: "POST",
        body: { email: "metrics@example.com", password: "password123" }
    });
    const token = login.data.data.token;

    const monitor = await Monitor.create({
        userId: user._id,
        name: "Metrics API",
        url: "https://metrics.example.com/health"
    });

    const now = Date.now();
    // Insert 100 checks across the last 50 minutes (with 1 spike of 800ms and 5 failures)
    const docs = [];
    for (let i = 0; i < 100; i++) {
        const checkedAt = new Date(now - (100 - i) * 30 * 1000);
        const isFail = i >= 90 && i < 95;
        const isSpike = i === 99;
        docs.push({
            monitorId: monitor._id,
            status: isFail ? "DOWN" : "UP",
            responseTime: isFail ? null : isSpike ? 800 : 50 + (i % 10) * 20, // 50..230ms + 800ms spike
            httpStatusCode: isFail ? null : 200,
            errorType: isFail ? "timeout" : null,
            failureCategory: isFail ? "NETWORK" : null,
            failureCode: isFail ? "TIMEOUT" : null,
            checkedAt
        });
    }
    await ProbeCheck.insertMany(docs);

    await Incident.create({
        monitorId: monitor._id,
        status: "RESOLVED",
        cause: "Request timed out",
        failureCategory: "NETWORK",
        failureCode: "TIMEOUT",
        startedAt: new Date(now - 5 * 60 * 1000),
        resolvedAt: new Date(now - 2 * 60 * 1000),
        duration: 180000
    });

    // Summary
    const summaryRes = await request(`/api/monitors/${monitor._id}/analytics/summary?range=1h`, {
        token
    });
    assert.equal(summaryRes.status, 200);
    const s = summaryRes.data.data;
    assert.equal(s.totalChecks, 100);
    assert.equal(s.successfulChecks, 95);
    assert.equal(s.failedChecks, 5);
    assert.equal(s.uptimePercentage, 95);
    assert.equal(s.minimumResponseTime, 50);
    assert.equal(s.maximumResponseTime, 800);
    assert.ok(s.p95ResponseTime >= 200);
    assert.ok(s.p99ResponseTime >= s.p95ResponseTime);
    assert.equal(s.totalDowntime, 180000);

    // Response-time time-series (chronological buckets)
    const tsRes = await request(`/api/monitors/${monitor._id}/analytics/response-time?range=1h`, {
        token
    });
    assert.equal(tsRes.status, 200);
    const points = tsRes.data.data.points;
    assert.ok(points.length > 0);
    for (let i = 1; i < points.length; i++) {
        assert.ok(new Date(points[i].timestamp) >= new Date(points[i - 1].timestamp));
    }

    // Latency distribution
    const distRes = await request(
        `/api/monitors/${monitor._id}/analytics/latency-distribution?range=1h`,
        { token }
    );
    assert.equal(distRes.status, 200);
    assert.equal(distRes.data.data.totalMeasured, 95);
    const bucket500Plus = distRes.data.data.distribution.find((b) => b.range === "500ms+");
    assert.equal(bucket500Plus.count, 1);

    // Availability timeline (chronological, includes UP & DOWN)
    const availRes = await request(
        `/api/monitors/${monitor._id}/analytics/availability?range=1h&limit=100`,
        { token }
    );
    assert.equal(availRes.status, 200);
    const timeline = availRes.data.data.timeline;
    assert.equal(timeline.length, 100);
    assert.equal(timeline.filter((t) => t.status === "DOWN").length, 5);

    // Incident analytics
    const incRes = await request(`/api/monitors/${monitor._id}/analytics/incidents?range=1h`, {
        token
    });
    assert.equal(incRes.status, 200);
    assert.equal(incRes.data.data.summary.totalIncidents, 1);
    assert.equal(incRes.data.data.summary.longestIncident, 180000);
});

