const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const mongoose = require("mongoose");

const DB_URI =
    process.env.MONGODB_URI_DEPLOYS_TEST ||
    "mongodb://127.0.0.1:27017/lazarus-monitor-deploys-test";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key";
process.env.JWT_EXPIRES_IN = "1d";
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || "lazarus-test-encryption-key-32bytes";

const app = require("../src/app");
const { connectDatabase, disconnectDatabase } = require("../src/config/database");
const User = require("../src/models/user.model");
const { IntegrationKey } = require("../src/models/integrationKey.model");
const renderService = require("../src/services/render.service");
const { encryptSecret } = require("../src/utils/encryption.utils");

let server;
let baseUrl;
const origListServices = renderService.listRenderServices;
const origRetrieveService = renderService.retrieveRenderService;
const origSuspendService = renderService.suspendRenderService;
const origResumeService = renderService.resumeRenderService;
const origListDeploys = renderService.listRenderDeploys;
const origTriggerDeploy = renderService.triggerRenderDeploy;
const origRetrieveDeploy = renderService.retrieveRenderDeploy;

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
    await Promise.all([User.syncIndexes(), IntegrationKey.syncIndexes()]);
    await Promise.all([User.deleteMany({}), IntegrationKey.deleteMany({})]);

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
    renderService.listRenderServices = origListServices;
    renderService.retrieveRenderService = origRetrieveService;
    renderService.suspendRenderService = origSuspendService;
    renderService.resumeRenderService = origResumeService;
    renderService.listRenderDeploys = origListDeploys;
    renderService.triggerRenderDeploy = origTriggerDeploy;
    renderService.retrieveRenderDeploy = origRetrieveDeploy;
    if (server) {
        await new Promise((resolve) => server.close(resolve));
    }
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
});

test("Deploys API: lists services, lists deploys, triggers deploy, retrieves deploy, and enforces ownership", async () => {
    const regA = await request("/api/auth/register", {
        method: "POST",
        body: { name: "Deploy A", email: "deploy.a@example.com", password: "password123" }
    });
    const tokenA = regA.data.data.token;

    const regB = await request("/api/auth/register", {
        method: "POST",
        body: { name: "Deploy B", email: "deploy.b@example.com", password: "password123" }
    });
    const tokenB = regB.data.data.token;

    // 1. Missing Render key -> 400 RENDER_KEY_MISSING
    const noKeyRes = await request("/api/deploys/services", { token: tokenA });
    assert.equal(noKeyRes.status, 400);
    assert.equal(noKeyRes.data.code, "RENDER_KEY_MISSING");

    // Seed encrypted Render key for User A
    const enc = encryptSecret("rnd_live_deploy_secret_1234");
    const keyDoc = await IntegrationKey.create({
        userId: regA.data.data.user.id,
        label: "Render Prod",
        provider: "render",
        ...enc,
        status: "VALID",
        ownerId: "own-1"
    });

    // 2. List services
    renderService.listRenderServices = async (apiKey) => {
        assert.equal(apiKey, "rnd_live_deploy_secret_1234");
        return [
            {
                service: {
                    id: "srv-abc123",
                    name: "lazarus-api",
                    type: "web_service",
                    serviceDetails: { url: "https://lazarus-api.onrender.com" }
                },
                cursor: "cur-1"
            }
        ];
    };

    const svcRes = await request("/api/deploys/services", { token: tokenA });
    assert.equal(svcRes.status, 200);
    assert.equal(svcRes.data.data.length, 1);
    assert.equal(svcRes.data.data[0].id, "srv-abc123");

    // 3. List deploys for service
    renderService.listRenderDeploys = async (apiKey, serviceId, filters) => {
        assert.equal(apiKey, "rnd_live_deploy_secret_1234");
        assert.equal(serviceId, "srv-abc123");
        assert.equal(filters.status, "live");
        return [
            {
                deploy: {
                    id: "dep-111",
                    status: "live",
                    trigger: "new_commit",
                    commit: { id: "abcdef1234567", message: "Fix healthcheck" },
                    startedAt: "2026-12-20T10:00:00.000Z",
                    finishedAt: "2026-12-20T10:02:00.000Z"
                },
                cursor: "dcur-1"
            }
        ];
    };

    const depRes = await request("/api/deploys/services/srv-abc123?status=live", { token: tokenA });
    assert.equal(depRes.status, 200);
    assert.equal(depRes.data.data.length, 1);
    assert.equal(depRes.data.data[0].id, "dep-111");
    assert.equal(depRes.data.data[0].status, "live");

    // 4. Trigger deploy
    renderService.triggerRenderDeploy = async (apiKey, serviceId, options) => {
        assert.equal(apiKey, "rnd_live_deploy_secret_1234");
        assert.equal(serviceId, "srv-abc123");
        assert.equal(options.deployMode, "deploy_only");
        return { id: "dep-222", status: "created", trigger: "api" };
    };

    const trigRes = await request("/api/deploys/services/srv-abc123", {
        method: "POST",
        token: tokenA,
        body: { deployMode: "deploy_only" }
    });
    assert.equal(trigRes.status, 201);
    assert.equal(trigRes.data.data.id, "dep-222");

    // 5. Retrieve single deploy
    renderService.retrieveRenderDeploy = async (apiKey, serviceId, deployId) => {
        assert.equal(apiKey, "rnd_live_deploy_secret_1234");
        assert.equal(serviceId, "srv-abc123");
        assert.equal(deployId, "dep-111");
        return { id: "dep-111", status: "live", trigger: "new_commit" };
    };

    const retRes = await request("/api/deploys/services/srv-abc123/dep-111", { token: tokenA });
    assert.equal(retRes.status, 200);
    assert.equal(retRes.data.data.id, "dep-111");

    // 5b. Cancel deploy
    const origCancel = renderService.cancelRenderDeploy;
    renderService.cancelRenderDeploy = async (apiKey, serviceId, deployId) => {
        assert.equal(apiKey, "rnd_live_deploy_secret_1234");
        assert.equal(serviceId, "srv-abc123");
        assert.equal(deployId, "dep-111");
        return { id: "dep-111", status: "canceled" };
    };
    const cancelRes = await request("/api/deploys/services/srv-abc123/dep-111/cancel", {
        method: "POST",
        token: tokenA
    });
    renderService.cancelRenderDeploy = origCancel;
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.data.data.id, "dep-111");
    assert.equal(cancelRes.data.data.status, "canceled");

    // 6. Retrieve, suspend, and resume service
    renderService.retrieveRenderService = async (apiKey, serviceId) => {
        assert.equal(apiKey, "rnd_live_deploy_secret_1234");
        assert.equal(serviceId, "srv-abc123");
        return {
            id: "srv-abc123",
            name: "lazarus-api",
            type: "web_service",
            suspended: "suspended",
            suspenders: ["user"],
            serviceDetails: { url: "https://lazarus-api.onrender.com" }
        };
    };
    const infoRes = await request("/api/deploys/services/srv-abc123/info", { token: tokenA });
    assert.equal(infoRes.status, 200);
    assert.equal(infoRes.data.data.suspended, "suspended");

    renderService.resumeRenderService = async (apiKey, serviceId) => {
        assert.equal(apiKey, "rnd_live_deploy_secret_1234");
        assert.equal(serviceId, "srv-abc123");
        return null;
    };
    const resumeRes = await request("/api/deploys/services/srv-abc123/resume", {
        method: "POST",
        token: tokenA
    });
    assert.equal(resumeRes.status, 200);
    assert.equal(resumeRes.data.data.suspended, "not_suspended");

    renderService.suspendRenderService = async (apiKey, serviceId) => {
        assert.equal(apiKey, "rnd_live_deploy_secret_1234");
        assert.equal(serviceId, "srv-abc123");
        return null;
    };
    const suspendRes = await request("/api/deploys/services/srv-abc123/suspend", {
        method: "POST",
        token: tokenA
    });
    assert.equal(suspendRes.status, 200);
    assert.equal(suspendRes.data.data.suspended, "suspended");

    // 7. Cross-user isolation (User B cannot use User A's integrationId)
    const crossRes = await request(`/api/deploys/services?integrationId=${keyDoc._id}`, {
        token: tokenB
    });
    assert.equal(crossRes.status, 400);
    assert.equal(crossRes.data.code, "RENDER_KEY_MISSING");
});

