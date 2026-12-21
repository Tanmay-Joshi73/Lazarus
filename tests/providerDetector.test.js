const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const mongoose = require("mongoose");

const DB_URI =
    process.env.MONGODB_URI_PROVIDER_TEST ||
    "mongodb://127.0.0.1:27017/lazarus-monitor-provider-test";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key";
process.env.JWT_EXPIRES_IN = "1d";

const app = require("../src/app");
const { connectDatabase, disconnectDatabase } = require("../src/config/database");
const User = require("../src/models/user.model");
const { Monitor } = require("../src/models/monitor.model");
const { detectMonitorProvider } = require("../src/utils/providerDetector.utils");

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
    await Promise.all([User.syncIndexes(), Monitor.syncIndexes()]);
    await Promise.all([User.deleteMany({}), Monitor.deleteMany({})]);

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

test("detectMonitorProvider unit tests: Render, non-Render, invalid URL, unsupported protocol", () => {
    const r1 = detectMonitorProvider("https://my-api.onrender.com");
    assert.deepEqual(r1, {
        provider: "RENDER",
        hostname: "my-api.onrender.com",
        isRenderService: true,
        autoHealingAvailable: true
    });

    const r2 = detectMonitorProvider("https://dashboard.onrender.com/login");
    assert.equal(r2.provider, "RENDER");
    assert.equal(r2.isRenderService, true);

    const r3 = detectMonitorProvider("https://onrender.com");
    assert.equal(r3.provider, "RENDER");

    const r4 = detectMonitorProvider("https://example.com");
    assert.deepEqual(r4, {
        provider: "UNKNOWN",
        hostname: "example.com",
        isRenderService: false,
        autoHealingAvailable: false
    });

    // Must NOT match merely because "render" appears in hostname
    const r5 = detectMonitorProvider("https://render-example.com");
    assert.equal(r5.provider, "UNKNOWN");
    assert.equal(r5.isRenderService, false);

    assert.throws(() => detectMonitorProvider("not-a-valid-url"));
    assert.throws(() => detectMonitorProvider("ftp://my-api.onrender.com"));
});

test("POST /api/monitors/detect-provider route validation, auth, and non-persistence", async () => {
    // Unauthenticated -> 401
    const unauth = await request("/api/monitors/detect-provider", {
        method: "POST",
        body: { url: "https://my-api.onrender.com" }
    });
    assert.equal(unauth.status, 401);

    const reg = await request("/api/auth/register", {
        method: "POST",
        body: { name: "Provider User", email: "provider@example.com", password: "password123" }
    });
    const token = reg.data.data.token;

    // Render URL -> 200 RENDER
    const renderRes = await request("/api/monitors/detect-provider", {
        method: "POST",
        token,
        body: { url: "https://my-api.onrender.com" }
    });
    assert.equal(renderRes.status, 200);
    assert.deepEqual(renderRes.data.data, {
        provider: "RENDER",
        hostname: "my-api.onrender.com",
        isRenderService: true,
        autoHealingAvailable: true
    });

    // Non-Render URL -> 200 UNKNOWN
    const unknownRes = await request("/api/monitors/detect-provider", {
        method: "POST",
        token,
        body: { url: "https://render-example.com" }
    });
    assert.equal(unknownRes.status, 200);
    assert.deepEqual(unknownRes.data.data, {
        provider: "UNKNOWN",
        hostname: "render-example.com",
        isRenderService: false,
        autoHealingAvailable: false
    });

    // Invalid URL -> 400
    const badUrl = await request("/api/monitors/detect-provider", {
        method: "POST",
        token,
        body: { url: "not-a-url" }
    });
    assert.equal(badUrl.status, 400);

    // Unsupported protocol -> 400
    const badProto = await request("/api/monitors/detect-provider", {
        method: "POST",
        token,
        body: { url: "ftp://my-api.onrender.com" }
    });
    assert.equal(badProto.status, 400);

    // Must not create any Monitor document
    assert.equal(await Monitor.countDocuments({}), 0);
});

