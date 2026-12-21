const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const mongoose = require("mongoose");

const DB_URI =
    process.env.MONGODB_URI_AUTO_HEALING_TEST ||
    process.env.MONGODB_URI ||
    "mongodb://127.0.0.1:27017/lazarus-monitor-auto-healing-test";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key";
process.env.JWT_EXPIRES_IN = "1d";
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || "lazarus-test-encryption-key-32bytes";

const app = require("../src/app");
const { connectDatabase, disconnectDatabase } = require("../src/config/database");
const User = require("../src/models/user.model");
const { Monitor } = require("../src/models/monitor.model");
const { Incident } = require("../src/models/incident.model");
const { Deployment } = require("../src/models/deployment.model");
const { IntegrationKey } = require("../src/models/integrationKey.model");
const renderService = require("../src/services/render.service");
const probeService = require("../service/monitor.service");
const autoHealingService = require("../src/services/autoHealing.service");
const { encryptSecret } = require("../src/utils/encryption.utils");
const { AppError } = require("../src/utils/errors");

let server;
let baseUrl;
const originalRetrieveRenderService = renderService.retrieveRenderService;
const originalListAllRenderServices = renderService.listAllRenderServices;
const originalResumeRenderService = renderService.resumeRenderService;
const originalTriggerRenderDeploy = renderService.triggerRenderDeploy;
const originalRetrieveRenderDeploy = renderService.retrieveRenderDeploy;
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

const createUserMonitorAndKey = async (suffix, monitorOverrides = {}) => {
    const reg = await request("/api/auth/register", {
        method: "POST",
        body: {
            name: `Heal User ${suffix}`,
            email: `heal-${suffix}@example.com`,
            password: "Password123!"
        }
    });
    assert.equal(reg.status, 201);
    const userId = reg.data.data.user.id || reg.data.data.user._id;
    const token = reg.data.data.token;

    const rawKey = `rnd_key_${suffix}_1234`;
    const { encryptedKey, iv, authTag } = encryptSecret(rawKey);
    const keyDoc = await IntegrationKey.create({
        userId,
        label: "Render Key",
        provider: "render",
        encryptedKey,
        iv,
        authTag,
        last4: rawKey.slice(-4),
        status: "VALID"
    });

    const monitor = await Monitor.create({
        userId,
        name: `Render Monitor ${suffix}`,
        url: `https://app-${suffix}.onrender.com/health`,
        autoHealingEnabled: true,
        autoHealingStatusCodes: [500, 503],
        renderServiceId: `srv-${suffix}`,
        integrationKeyId: keyDoc._id,
        ...monitorOverrides
    });

    return { userId, token, keyDoc, monitor };
};

const seedIncidents = async (monitorId, entries) => {
    const baseTime = Date.now() - 600_000;
    for (let i = 0; i < entries.length; i += 1) {
        const entry = entries[i];
        await Incident.create({
            monitorId,
            status: entry.status || "RESOLVED",
            cause: `Unexpected HTTP status ${entry.httpStatusCode}`,
            httpStatusCode: entry.httpStatusCode,
            startedAt: new Date(baseTime + i * 60_000),
            resolvedAt: entry.status === "OPEN" ? null : new Date(baseTime + i * 60_000 + 30_000),
            duration: entry.status === "OPEN" ? null : 30_000
        });
    }
};

test.before(async () => {
    await connectDatabase(DB_URI);
    await Promise.all([
        User.syncIndexes(),
        Monitor.syncIndexes(),
        Incident.syncIndexes(),
        Deployment.syncIndexes(),
        IntegrationKey.syncIndexes()
    ]);
    await Promise.all([
        User.deleteMany({}),
        Monitor.deleteMany({}),
        Incident.deleteMany({}),
        Deployment.deleteMany({}),
        IntegrationKey.deleteMany({})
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
    renderService.retrieveRenderService = originalRetrieveRenderService;
    renderService.listAllRenderServices = originalListAllRenderServices;
    renderService.resumeRenderService = originalResumeRenderService;
    renderService.triggerRenderDeploy = originalTriggerRenderDeploy;
    renderService.retrieveRenderDeploy = originalRetrieveRenderDeploy;
    probeService.probeUrl = originalProbeUrl;
    if (server) {
        await new Promise((resolve) => server.close(resolve));
    }
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
});

test("1 & 3. Fewer than 3 matching incidents or unconfigured status code does not trigger recovery", async () => {
    const { userId, monitor } = await createUserMonitorAndKey("1");
    await seedIncidents(monitor._id, [
        { httpStatusCode: 503, status: "RESOLVED" },
        { httpStatusCode: 500, status: "RESOLVED" },
        { httpStatusCode: 503, status: "OPEN" }
    ]);

    // Only 2 matching 503 incidents -> ineligible
    const res1 = await autoHealingService.evaluateAndPrepareAutoHealing({
        userId,
        monitorId: monitor._id,
        httpStatusCode: 503
    });
    assert.equal(res1.eligible, false);
    assert.equal(res1.reason, "INSUFFICIENT_MATCHING_INCIDENTS");
    assert.equal(res1.matchingCount, 2);

    // Unconfigured status code (404 not in [500, 503]) -> ineligible
    const res2 = await autoHealingService.evaluateAndPrepareAutoHealing({
        userId,
        monitorId: monitor._id,
        httpStatusCode: 404
    });
    assert.equal(res2.eligible, false);
    assert.equal(res2.reason, "STATUS_CODE_NOT_CONFIGURED");
    assert.equal(await Deployment.countDocuments({ monitorId: monitor._id }), 0);
});

test("2, 9 & 10. Three matching incidents: active service marked ready, suspended service requires confirmation, no resume/deploy called", async () => {
    let resumeCalled = false;
    let deployCalled = false;
    renderService.resumeRenderService = async () => {
        resumeCalled = true;
    };
    renderService.triggerRenderDeploy = async () => {
        deployCalled = true;
    };

    // Case A: Active service
    const activeCtx = await createUserMonitorAndKey("2a");
    await seedIncidents(activeCtx.monitor._id, [
        { httpStatusCode: 503, status: "RESOLVED" },
        { httpStatusCode: 404, status: "RESOLVED" },
        { httpStatusCode: 503, status: "RESOLVED" },
        { httpStatusCode: 503, status: "OPEN" }
    ]);

    renderService.retrieveRenderService = async (_key, serviceId) => ({
        id: serviceId,
        name: "active-app",
        suspended: "not_suspended",
        serviceDetails: { url: activeCtx.monitor.url }
    });

    const activeRes = await autoHealingService.evaluateAndPrepareAutoHealing({
        userId: activeCtx.userId,
        monitorId: activeCtx.monitor._id,
        httpStatusCode: 503
    });

    assert.equal(activeRes.eligible, true);
    assert.equal(activeRes.action, "READY_FOR_DEPLOYMENT");
    assert.equal(activeRes.readyForDeployment, true);
    assert.equal(activeRes.confirmationRequired, false);
    assert.equal(activeRes.deployment.status, "PENDING");
    assert.equal(activeRes.deployment.resumeRequired, false);
    assert.equal(activeRes.deployment.resumeStatus, "NOT_REQUIRED");
    assert.equal(activeRes.deployment.attemptNumber, 1);

    // Case B: Suspended service
    const suspCtx = await createUserMonitorAndKey("2b");
    await seedIncidents(suspCtx.monitor._id, [
        { httpStatusCode: 500, status: "RESOLVED" },
        { httpStatusCode: 500, status: "RESOLVED" },
        { httpStatusCode: 500, status: "OPEN" }
    ]);

    renderService.retrieveRenderService = async (_key, serviceId) => ({
        id: serviceId,
        name: "suspended-app",
        suspended: "suspended",
        serviceDetails: { url: suspCtx.monitor.url }
    });

    const suspRes = await autoHealingService.evaluateAndPrepareAutoHealing({
        userId: suspCtx.userId,
        monitorId: suspCtx.monitor._id,
        httpStatusCode: 500
    });

    assert.equal(suspRes.eligible, true);
    assert.equal(suspRes.action, "CONFIRMATION_REQUIRED");
    assert.equal(suspRes.confirmationRequired, true);
    assert.equal(suspRes.readyForDeployment, false);
    assert.equal(suspRes.deployment.serviceStatusBefore, "suspended");
    assert.equal(suspRes.deployment.resumeRequired, true);
    assert.equal(suspRes.deployment.resumeStatus, "WAITING_CONFIRMATION");
    assert.equal(resumeCalled, false);
    assert.equal(deployCalled, false);
});

test("4, 5, 6 & 7. Deployment limits: attempts 1-3, 30m cooldown stored on 3rd attempt, blocked during cooldown, resets after expiry", async () => {
    const { monitor } = await createUserMonitorAndKey("limits");
    const t0 = new Date("2026-12-21T10:00:00.000Z");

    const r1 = await autoHealingService.reserveAutoHealingAttempt({ monitorId: monitor._id, now: t0 });
    assert.equal(r1.autoHealingAttemptCount, 1);
    assert.equal(r1.nextCountdownAt, null);

    const r2 = await autoHealingService.reserveAutoHealingAttempt({
        monitorId: monitor._id,
        now: new Date(t0.getTime() + 60_000)
    });
    assert.equal(r2.autoHealingAttemptCount, 2);
    assert.equal(r2.nextCountdownAt, null);

    const t3 = new Date(t0.getTime() + 120_000);
    const r3 = await autoHealingService.reserveAutoHealingAttempt({
        monitorId: monitor._id,
        now: t3
    });
    assert.equal(r3.autoHealingAttemptCount, 3);
    assert.equal(
        r3.nextCountdownAt.getTime(),
        t3.getTime() + autoHealingService.AUTO_HEALING_COOLDOWN_MS
    );

    // Cooldown active -> blocked
    await assert.rejects(
        autoHealingService.reserveAutoHealingAttempt({
            monitorId: monitor._id,
            now: new Date(t3.getTime() + 10 * 60_000)
        }),
        (err) => err.code === "AUTO_HEALING_COOLDOWN_ACTIVE"
    );

    // Cooldown expired -> resets counter and allows new attempt (becomes 1)
    const afterCooldown = new Date(t3.getTime() + autoHealingService.AUTO_HEALING_COOLDOWN_MS + 1000);
    const rReset = await autoHealingService.reserveAutoHealingAttempt({
        monitorId: monitor._id,
        now: afterCooldown
    });
    assert.equal(rReset.autoHealingAttemptCount, 1);
    assert.equal(rReset.nextCountdownAt, null);
});

test("8. Concurrent reservation requests cannot exceed 3 attempts", async () => {
    const { monitor } = await createUserMonitorAndKey("concurrent");
    const now = new Date("2026-12-21T11:00:00.000Z");

    const results = await Promise.allSettled(
        Array.from({ length: 6 }, () =>
            autoHealingService.reserveAutoHealingAttempt({ monitorId: monitor._id, now })
        )
    );

    const succeeded = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    assert.equal(succeeded.length, 3);
    assert.equal(rejected.length, 3);

    const finalMonitor = await Monitor.findById(monitor._id).lean();
    assert.equal(finalMonitor.autoHealingAttemptCount, 3);
    assert.ok(finalMonitor.nextCountdownAt);
});

test("11. Failed Render API request still counts as an initiated attempt and records FAILED Deployment", async () => {
    const { userId, monitor } = await createUserMonitorAndKey("11");
    await seedIncidents(monitor._id, [
        { httpStatusCode: 503, status: "RESOLVED" },
        { httpStatusCode: 503, status: "RESOLVED" },
        { httpStatusCode: 503, status: "OPEN" }
    ]);

    renderService.retrieveRenderService = async () => {
        throw new AppError("Service Unavailable", 503, "RENDER_UNAVAILABLE");
    };

    await assert.rejects(
        autoHealingService.evaluateAndPrepareAutoHealing({
            userId,
            monitorId: monitor._id,
            httpStatusCode: 503
        }),
        (err) => err.code === "RENDER_API_UNAVAILABLE"
    );

    const updatedMonitor = await Monitor.findById(monitor._id).lean();
    assert.equal(updatedMonitor.autoHealingAttemptCount, 1);

    const dep = await Deployment.findOne({ monitorId: monitor._id }).lean();
    assert.ok(dep);
    assert.equal(dep.status, "FAILED");
    assert.equal(dep.result, "FAILED");
    assert.equal(dep.failureReason, "RENDER_API_UNAVAILABLE");
    assert.equal(dep.attemptNumber, 1);
});

test("12. Declining suspended-service confirmation cancels Deployment and does not consume an attempt", async () => {
    const { userId, token, monitor } = await createUserMonitorAndKey("12");
    await seedIncidents(monitor._id, [
        { httpStatusCode: 503, status: "RESOLVED" },
        { httpStatusCode: 503, status: "RESOLVED" },
        { httpStatusCode: 503, status: "OPEN" }
    ]);

    renderService.retrieveRenderService = async (_key, serviceId) => ({
        id: serviceId,
        name: "suspended-decline",
        suspended: "suspended",
        serviceDetails: { url: monitor.url }
    });

    const evalRes = await request(`/api/monitors/${monitor._id}/auto-healing/evaluate`, {
        method: "POST",
        token,
        body: { httpStatusCode: 503 }
    });
    assert.equal(evalRes.status, 200);
    assert.equal(evalRes.data.data.confirmationRequired, true);
    const deploymentId = evalRes.data.data.deployment._id;

    let monAfterEval = await Monitor.findById(monitor._id).lean();
    assert.equal(monAfterEval.autoHealingAttemptCount, 1);

    const declineRes = await request(
        `/api/monitors/${monitor._id}/auto-healing/deployments/${deploymentId}/decline`,
        {
            method: "POST",
            token
        }
    );
    assert.equal(declineRes.status, 200);
    assert.equal(declineRes.data.data.status, "CANCELLED");
    assert.equal(declineRes.data.data.result, "CANCELLED");

    const monAfterDecline = await Monitor.findById(monitor._id).lean();
    assert.equal(monAfterDecline.autoHealingAttemptCount, 0);
    assert.equal(monAfterDecline.nextCountdownAt, null);
});

test("13. executeAutoHealing & manual /heal endpoint resume suspended service first then trigger redeploy", async () => {
    const { token, monitor } = await createUserMonitorAndKey("13");
    const callOrder = [];

    let resumedFlag = false;
    renderService.retrieveRenderService = async (_key, serviceId) => {
        callOrder.push("retrieve");
        return {
            id: serviceId,
            name: "suspended-heal-app",
            suspended: resumedFlag ? "not_suspended" : "suspended",
            serviceDetails: { url: monitor.url }
        };
    };
    renderService.resumeRenderService = async (_key, serviceId) => {
        resumedFlag = true;
        callOrder.push(`resume:${serviceId}`);
        return { id: serviceId };
    };
    renderService.triggerRenderDeploy = async (_key, serviceId) => {
        callOrder.push(`deploy:${serviceId}`);
        return { id: "dep-auto-123", status: "build_in_progress" };
    };

    const res = await request(`/api/monitors/${monitor._id}/auto-healing/heal`, {
        method: "POST",
        token
    });

    assert.equal(res.status, 200);
    assert.equal(res.data.success, true);
    assert.equal(res.data.data.executed, true);
    assert.equal(res.data.data.resumed, true);
    assert.deepEqual(callOrder, [
        "retrieve",
        `resume:${monitor.renderServiceId}`,
        "retrieve",
        `deploy:${monitor.renderServiceId}`
    ]);
    assert.equal(res.data.data.deployment.resumeRequired, true);
    assert.equal(res.data.data.deployment.resumeStatus, "ACTIVE");
    assert.equal(res.data.data.deployment.status, "COMPLETED");
    assert.equal(res.data.data.deployment.result, "SUCCESS");
    assert.equal(res.data.data.deployment.renderDeploymentId, "dep-auto-123");
});

test("14. /inspect detects suspended without consuming attempt and /verify-ping wakes up, resolves incident, and re-enables paused monitor", async () => {
    const { token, monitor } = await createUserMonitorAndKey("14", {
        isActive: false,
        currentStatus: "NEEDS_ATTENTION",
        consecutiveFailures: 3
    });

    await Incident.create({
        monitorId: monitor._id,
        status: "OPEN",
        cause: "Unexpected HTTP status 503",
        httpStatusCode: 503,
        startedAt: new Date(Date.now() - 120_000)
    });

    let resumed14 = false;
    renderService.retrieveRenderService = async (_key, serviceId) => ({
        id: serviceId,
        name: "paused-suspended-app",
        suspended: resumed14 ? "not_suspended" : "suspended",
        serviceDetails: { url: monitor.url }
    });

    const inspectRes = await request(`/api/monitors/${monitor._id}/auto-healing/inspect`, {
        method: "POST",
        token
    });
    assert.equal(inspectRes.status, 200);
    assert.equal(inspectRes.data.data.isSuspended, true);

    // Inspect should NOT consume an attempt
    const monAfterInspect = await Monitor.findById(monitor._id).lean();
    assert.equal(monAfterInspect.autoHealingAttemptCount, 0);

    // Execute heal (resume + deploy)
    renderService.resumeRenderService = async (_key, serviceId) => {
        resumed14 = true;
        return { id: serviceId };
    };
    renderService.triggerRenderDeploy = async () => ({ id: "dep-wake-999" });

    const healRes = await request(`/api/monitors/${monitor._id}/auto-healing/heal`, {
        method: "POST",
        token
    });
    assert.equal(healRes.status, 200);
    const deploymentId = healRes.data.data.deployment._id;

    // First verify-ping: still starting (503) -> isUp: false, monitor stays paused
    renderService.retrieveRenderDeploy = async () => ({ id: "dep-wake-999", status: "update_in_progress" });
    probeService.probeUrl = async () => ({
        ok: false,
        status: 503,
        statusText: "Service Unavailable",
        responseTime: 90,
        outcome: "http_error"
    });

    const ping1 = await request(`/api/monitors/${monitor._id}/auto-healing/verify-ping`, {
        method: "POST",
        token,
        body: { deploymentId, renderDeploymentId: "dep-wake-999" }
    });
    assert.equal(ping1.status, 200);
    assert.equal(ping1.data.data.isUp, false);
    assert.equal(ping1.data.data.monitoringResumed, false);

    // Second verify-ping: awake (200) -> isUp: true, monitor re-activated, incident resolved
    renderService.retrieveRenderDeploy = async () => ({ id: "dep-wake-999", status: "live" });
    probeService.probeUrl = async () => ({
        ok: true,
        status: 200,
        statusText: "OK",
        responseTime: 45,
        outcome: "success"
    });

    const ping2 = await request(`/api/monitors/${monitor._id}/auto-healing/verify-ping`, {
        method: "POST",
        token,
        body: { deploymentId, renderDeploymentId: "dep-wake-999" }
    });
    assert.equal(ping2.status, 200);
    assert.equal(ping2.data.data.isUp, true);
    assert.equal(ping2.data.data.monitoringResumed, true);

    const updatedMon = await Monitor.findById(monitor._id).lean();
    assert.equal(updatedMon.isActive, true);
    assert.equal(updatedMon.currentStatus, "UP");
    assert.equal(updatedMon.consecutiveFailures, 0);

    const openIncidents = await Incident.countDocuments({ monitorId: monitor._id, status: "OPEN" });
    assert.equal(openIncidents, 0);
});

test("15. Healthy UP monitor cannot be inspected or healed via auto-healing endpoints", async () => {
    const { token, monitor } = await createUserMonitorAndKey("15", {
        isActive: true,
        currentStatus: "UP"
    });

    const inspectRes = await request(`/api/monitors/${monitor._id}/auto-healing/inspect`, {
        method: "POST",
        token
    });
    assert.equal(inspectRes.status, 400);
    assert.equal(inspectRes.data.code, "MONITOR_ALREADY_HEALTHY");

    const healRes = await request(`/api/monitors/${monitor._id}/auto-healing/heal`, {
        method: "POST",
        token
    });
    assert.equal(healRes.status, 400);
    assert.equal(healRes.data.code, "MONITOR_ALREADY_HEALTHY");
});

test("16. Setup authorize-resume activates suspended service without deploying and persists renderResumeAuthorized; untrusted client flag is ignored", async () => {
    const { userId, token, keyDoc } = await createUserMonitorAndKey("16");
    let deployCalled = false;
    let isSuspended = true;

    renderService.listAllRenderServices = async () => [
        {
            id: "srv-setup-16",
            name: "setup-app-16",
            suspended: isSuspended ? "suspended" : "not_suspended",
            serviceDetails: { url: "https://setup-16.onrender.com" }
        }
    ];
    renderService.retrieveRenderService = async (_key, serviceId) => ({
        id: serviceId,
        name: "setup-app-16",
        suspended: isSuspended ? "suspended" : "not_suspended",
        serviceDetails: { url: "https://setup-16.onrender.com" }
    });
    renderService.resumeRenderService = async (_key, serviceId) => {
        isSuspended = false;
        return { id: serviceId };
    };
    renderService.triggerRenderDeploy = async () => {
        deployCalled = true;
        return { id: "should-not-happen" };
    };

    // Attempt to pass renderResumeAuthorized: true directly without setup authorization -> ignored
    probeService.probeUrl = async () => ({
        ok: true,
        status: 200,
        statusText: "OK",
        responseTime: 25,
        outcome: "success"
    });

    const untrustedRes = await request("/api/monitors", {
        method: "POST",
        token,
        body: {
            name: "Untrusted Flag Monitor",
            url: "https://setup-16.onrender.com/health",
            autoHealingEnabled: true,
            autoHealingStatusCodes: [503],
            renderServiceId: "srv-setup-16",
            integrationKeyId: String(keyDoc._id),
            renderResumeAuthorized: true
        }
    });
    assert.equal(untrustedRes.status, 201);
    assert.equal(untrustedRes.data.data.monitor.renderResumeAuthorized, false);

    // Now perform official setup authorization on existing monitor
    const authRes = await request(
        `/api/monitors/${untrustedRes.data.data.monitor._id}/auto-healing/authorize-resume`,
        {
            method: "POST",
            token
        }
    );
    assert.equal(authRes.status, 200);
    assert.equal(authRes.data.data.authorized, true);
    assert.equal(authRes.data.data.resumed, true);
    assert.equal(deployCalled, false);

    const updatedMon = await Monitor.findById(untrustedRes.data.data.monitor._id).lean();
    assert.equal(updatedMon.renderResumeAuthorized, true);
    assert.equal(updatedMon.autoHealingEnabled, true);
    assert.equal(updatedMon.renderServiceStatus, "not_suspended");
    assert.ok(updatedMon.renderServiceVerifiedAt);
    assert.equal(updatedMon.userId.toString(), String(userId));
});

test("17, 18 & 19. Authorized suspended monitor auto-resumes & deploys without extra attempt; unauthorized suspended monitor is blocked", async () => {
    // Authorized monitor
    const authCtx = await createUserMonitorAndKey("17a", { renderResumeAuthorized: true });
    await seedIncidents(authCtx.monitor._id, [
        { httpStatusCode: 503, status: "RESOLVED" },
        { httpStatusCode: 503, status: "RESOLVED" },
        { httpStatusCode: 503, status: "OPEN" }
    ]);

    let isSuspended = true;
    let resumeCount = 0;
    let deployCount = 0;

    renderService.retrieveRenderService = async (_key, serviceId) => ({
        id: serviceId,
        name: "auth-app",
        suspended: isSuspended ? "suspended" : "not_suspended",
        serviceDetails: { url: authCtx.monitor.url }
    });
    renderService.resumeRenderService = async (_key, serviceId) => {
        resumeCount += 1;
        isSuspended = false;
        return { id: serviceId };
    };
    renderService.triggerRenderDeploy = async () => {
        deployCount += 1;
        return { id: "dep-17a" };
    };

    const execRes = await autoHealingService.executeAutoHealing({
        userId: authCtx.userId,
        monitorId: authCtx.monitor._id,
        httpStatusCode: 503,
        pollIntervalMs: 1,
        maxPollAttempts: 3
    });

    assert.equal(execRes.executed, true);
    assert.equal(execRes.resumed, true);
    assert.equal(resumeCount, 1);
    assert.equal(deployCount, 1);

    // Resuming does not consume an extra deployment attempt (attemptCount === 1)
    const monAfter = await Monitor.findById(authCtx.monitor._id).lean();
    assert.equal(monAfter.autoHealingAttemptCount, 1);
    assert.equal(await Deployment.countDocuments({ monitorId: authCtx.monitor._id }), 1);

    // Unauthorized monitor
    const unauthCtx = await createUserMonitorAndKey("17b", { renderResumeAuthorized: false });
    await seedIncidents(unauthCtx.monitor._id, [
        { httpStatusCode: 503, status: "RESOLVED" },
        { httpStatusCode: 503, status: "RESOLVED" },
        { httpStatusCode: 503, status: "OPEN" }
    ]);

    let unauthResumeCalled = false;
    let unauthDeployCalled = false;
    renderService.retrieveRenderService = async (_key, serviceId) => ({
        id: serviceId,
        name: "unauth-app",
        suspended: "suspended",
        serviceDetails: { url: unauthCtx.monitor.url }
    });
    renderService.resumeRenderService = async () => {
        unauthResumeCalled = true;
    };
    renderService.triggerRenderDeploy = async () => {
        unauthDeployCalled = true;
    };

    await assert.rejects(
        autoHealingService.executeAutoHealing({
            userId: unauthCtx.userId,
            monitorId: unauthCtx.monitor._id,
            httpStatusCode: 503,
            pollIntervalMs: 1,
            maxPollAttempts: 2
        }),
        (err) => err.code === "RENDER_RESUME_NOT_AUTHORIZED"
    );

    assert.equal(unauthResumeCalled, false);
    assert.equal(unauthDeployCalled, false);
});

test("20. Resumption timeout prevents deployment and marks Deployment FAILED", async () => {
    const ctx = await createUserMonitorAndKey("20", { renderResumeAuthorized: true });
    await seedIncidents(ctx.monitor._id, [
        { httpStatusCode: 503, status: "RESOLVED" },
        { httpStatusCode: 503, status: "RESOLVED" },
        { httpStatusCode: 503, status: "OPEN" }
    ]);

    let deployCalled = false;
    renderService.retrieveRenderService = async (_key, serviceId) => ({
        id: serviceId,
        name: "timeout-app",
        suspended: "suspended",
        serviceDetails: { url: ctx.monitor.url }
    });
    renderService.resumeRenderService = async (_key, serviceId) => ({ id: serviceId });
    renderService.triggerRenderDeploy = async () => {
        deployCalled = true;
        return { id: "should-not-deploy" };
    };

    await assert.rejects(
        autoHealingService.executeAutoHealing({
            userId: ctx.userId,
            monitorId: ctx.monitor._id,
            httpStatusCode: 503,
            pollIntervalMs: 1,
            maxPollAttempts: 2
        }),
        (err) => err.code === "RENDER_RESUME_TIMEOUT"
    );

    assert.equal(deployCalled, false);
    const dep = await Deployment.findOne({ monitorId: ctx.monitor._id }).lean();
    assert.equal(dep.status, "FAILED");
    assert.equal(dep.result, "FAILED");
    assert.equal(dep.failureReason, "RENDER_RESUME_TIMEOUT");
});

