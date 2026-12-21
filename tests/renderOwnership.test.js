const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const mongoose = require("mongoose");

const DB_URI =
    process.env.MONGODB_URI_RENDER_OWNERSHIP_TEST ||
    process.env.MONGODB_URI ||
    "mongodb://127.0.0.1:27017/lazarus-monitor-render-ownership-test";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key";
process.env.JWT_EXPIRES_IN = "1d";
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || "lazarus-test-encryption-key-32bytes";

const app = require("../src/app");
const { connectDatabase, disconnectDatabase } = require("../src/config/database");
const User = require("../src/models/user.model");
const { Monitor } = require("../src/models/monitor.model");
const { IntegrationKey } = require("../src/models/integrationKey.model");
const renderService = require("../src/services/render.service");
const probeService = require("../service/monitor.service");
const { encryptSecret } = require("../src/utils/encryption.utils");
const { AppError } = require("../src/utils/errors");

let server;
let baseUrl;
const originalListAllRenderServices = renderService.listAllRenderServices;
const originalMonitorUrl = probeService.monitorUrl;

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

const createTestUserAndToken = async (suffix) => {
    const email = `owner-${suffix}@example.com`;
    const reg = await request("/api/auth/register", {
        method: "POST",
        body: {
            name: `Owner ${suffix}`,
            email,
            password: "Password123!"
        }
    });
    assert.equal(reg.status, 201);
    return {
        userId: reg.data.data.user.id || reg.data.data.user._id,
        token: reg.data.data.token
    };
};

const createValidRenderKey = async (userId, rawKey, label = "My Render Key") => {
    const { encryptedKey, iv, authTag } = encryptSecret(rawKey);
    return IntegrationKey.create({
        userId,
        label,
        provider: "render",
        encryptedKey,
        iv,
        authTag,
        last4: rawKey.slice(-4),
        status: "VALID"
    });
};

test.before(async () => {
    await connectDatabase(DB_URI);
    await Promise.all([
        User.syncIndexes(),
        Monitor.syncIndexes(),
        IntegrationKey.syncIndexes()
    ]);
    await Promise.all([
        User.deleteMany({}),
        Monitor.deleteMany({}),
        IntegrationKey.deleteMany({})
    ]);

    probeService.monitorUrl = async () => ({
        isUp: true,
        statusCode: 200,
        responseTime: 42,
        errorType: null,
        errorMessage: null,
        headers: {},
        bodySnippet: ""
    });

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
    renderService.listAllRenderServices = originalListAllRenderServices;
    probeService.monitorUrl = originalMonitorUrl;
    if (server) {
        await new Promise((resolve) => server.close(resolve));
    }
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
});

test("1 & 6. User validates own Render service URL among multiple services with exact hostname match and creates monitor", async () => {
    const { userId, token } = await createTestUserAndToken("1");
    const keyDoc = await createValidRenderKey(userId, "rnd_valid_user1_1234");

    renderService.listAllRenderServices = async (apiKey) => {
        assert.equal(apiKey, "rnd_valid_user1_1234");
        return [
            {
                id: "srv-prefix",
                name: "my-api-2",
                serviceDetails: { url: "https://my-api-2.onrender.com" }
            },
            {
                id: "srv-exact",
                name: "my-api",
                serviceDetails: { url: "https://my-api.onrender.com" }
            }
        ];
    };

    const res = await request("/api/monitors/validate-render-service", {
        method: "POST",
        token,
        body: { url: "https://my-api.onrender.com/health" }
    });

    assert.equal(res.status, 200);
    assert.equal(res.data.success, true);
    assert.equal(res.data.data.provider, "RENDER");
    assert.equal(res.data.data.isRenderService, true);
    assert.equal(res.data.data.isAuthorized, true);
    assert.equal(res.data.data.autoHealingAvailable, true);
    assert.equal(res.data.data.renderServiceId, "srv-exact");
    assert.equal(res.data.data.serviceName, "my-api");
    assert.equal(res.data.data.encryptedKey, undefined);

    const createRes = await request("/api/monitors", {
        method: "POST",
        token,
        body: {
            name: "My Render API",
            url: "https://my-api.onrender.com/health",
            method: "GET",
            interval: 60,
            timeout: 10000,
            expectedStatusCodes: [200],
            autoHealingEnabled: true,
            autoHealingStatusCodes: [500, 503],
            renderServiceId: "srv-exact",
            integrationKeyId: String(keyDoc._id)
        }
    });

    assert.equal(createRes.status, 201);
    assert.equal(createRes.data.success, true);
});

test("2 & 5. Render URL belonging to another Render account or inaccessible service is rejected", async () => {
    const { userId, token } = await createTestUserAndToken("2");
    await createValidRenderKey(userId, "rnd_valid_user2_5678");

    renderService.listAllRenderServices = async () => [
        {
            id: "srv-mine",
            name: "mine",
            serviceDetails: { url: "https://mine.onrender.com" }
        }
    ];

    const res = await request("/api/monitors/validate-render-service", {
        method: "POST",
        token,
        body: { url: "https://other-account-app.onrender.com" }
    });

    assert.equal(res.status, 200);
    assert.equal(res.data.data.provider, "RENDER");
    assert.equal(res.data.data.isRenderService, true);
    assert.equal(res.data.data.isAuthorized, false);
    assert.equal(res.data.data.autoHealingAvailable, false);
    assert.equal(res.data.data.reason, "SERVICE_NOT_ACCESSIBLE");
    assert.equal(res.data.data.renderServiceId, undefined);
});

test("3. User with no Render API key connected receives RENDER_KEY_NOT_CONNECTED", async () => {
    const { token } = await createTestUserAndToken("3");

    const res = await request("/api/monitors/validate-render-service", {
        method: "POST",
        token,
        body: { url: "https://no-key-app.onrender.com" }
    });

    assert.equal(res.status, 200);
    assert.equal(res.data.data.isRenderService, true);
    assert.equal(res.data.data.isAuthorized, false);
    assert.equal(res.data.data.autoHealingAvailable, false);
    assert.equal(res.data.data.reason, "RENDER_KEY_NOT_CONNECTED");
});

test("4. Invalid or expired Render API key maps to RENDER_KEY_INVALID", async () => {
    const { userId, token } = await createTestUserAndToken("4");
    await createValidRenderKey(userId, "rnd_expired_key_9999");

    renderService.listAllRenderServices = async () => {
        throw new AppError("Unauthorized", 401, "RENDER_UNAUTHORIZED");
    };

    const res = await request("/api/monitors/validate-render-service", {
        method: "POST",
        token,
        body: { url: "https://expired-key-app.onrender.com" }
    });

    assert.equal(res.status, 200);
    assert.equal(res.data.data.isAuthorized, false);
    assert.equal(res.data.data.autoHealingAvailable, false);
    assert.equal(res.data.data.reason, "RENDER_KEY_INVALID");
});

test("7. Manipulated renderServiceId on monitor creation is rejected with 400 SERVICE_URL_MISMATCH", async () => {
    const { userId, token } = await createTestUserAndToken("7");
    await createValidRenderKey(userId, "rnd_valid_user7_1111");

    renderService.listAllRenderServices = async () => [
        {
            id: "srv-real",
            name: "real-app",
            serviceDetails: { url: "https://real-app.onrender.com" }
        }
    ];

    const res = await request("/api/monitors", {
        method: "POST",
        token,
        body: {
            name: "Tampered Monitor",
            url: "https://real-app.onrender.com",
            autoHealingEnabled: true,
            autoHealingStatusCodes: [500],
            renderServiceId: "srv-forged-other-service"
        }
    });

    assert.equal(res.status, 400);
    assert.equal(res.data.success, false);
    assert.equal(res.data.code, "SERVICE_URL_MISMATCH");
});

test("8. Attempting to use another user's IntegrationKey ID is blocked", async () => {
    const userA = await createTestUserAndToken("8a");
    const userB = await createTestUserAndToken("8b");
    const keyA = await createValidRenderKey(userA.userId, "rnd_user_a_secret_2222");

    renderService.listAllRenderServices = async () => [
        {
            id: "srv-a",
            name: "app-a",
            serviceDetails: { url: "https://app-a.onrender.com" }
        }
    ];

    const res = await request("/api/monitors", {
        method: "POST",
        token: userB.token,
        body: {
            name: "Cross-tenant Monitor",
            url: "https://app-a.onrender.com",
            autoHealingEnabled: true,
            autoHealingStatusCodes: [500],
            integrationKeyId: String(keyA._id)
        }
    });

    assert.equal(res.status, 403);
    assert.equal(res.data.success, false);
});

test("9. Render API rate limit (429) and unavailability (503) are handled cleanly", async () => {
    const { userId, token } = await createTestUserAndToken("9");
    await createValidRenderKey(userId, "rnd_valid_user9_3333");

    renderService.listAllRenderServices = async () => {
        throw new AppError("Too Many Requests", 429, "RENDER_RATE_LIMITED");
    };

    const rateRes = await request("/api/monitors/validate-render-service", {
        method: "POST",
        token,
        body: { url: "https://rate-limited.onrender.com" }
    });
    assert.equal(rateRes.status, 200);
    assert.equal(rateRes.data.data.isAuthorized, false);
    assert.equal(rateRes.data.data.reason, "RENDER_API_RATE_LIMITED");

    renderService.listAllRenderServices = async () => {
        throw new AppError("Service Unavailable", 503, "RENDER_UNAVAILABLE");
    };

    const unavailRes = await request("/api/monitors/validate-render-service", {
        method: "POST",
        token,
        body: { url: "https://unavailable.onrender.com" }
    });
    assert.equal(unavailRes.status, 200);
    assert.equal(unavailRes.data.data.isAuthorized, false);
    assert.equal(unavailRes.data.data.reason, "RENDER_API_UNAVAILABLE");
});

test("10. Normal non-Render URL follows normal monitor creation flow", async () => {
    const { token } = await createTestUserAndToken("10");

    const validateRes = await request("/api/monitors/validate-render-service", {
        method: "POST",
        token,
        body: { url: "https://example.com/health" }
    });

    assert.equal(validateRes.status, 200);
    assert.equal(validateRes.data.data.provider, "UNKNOWN");
    assert.equal(validateRes.data.data.isRenderService, false);
    assert.equal(validateRes.data.data.autoHealingAvailable, false);

    const createRes = await request("/api/monitors", {
        method: "POST",
        token,
        body: {
            name: "Standard Non-Render Monitor",
            url: "https://example.com/health",
            autoHealingEnabled: false,
            autoHealingStatusCodes: []
        }
    });

    assert.equal(createRes.status, 201);
    assert.equal(createRes.data.success, true);
});
