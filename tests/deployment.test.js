const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const mongoose = require("mongoose");

const DB_URI =
    process.env.MONGODB_URI_DEPLOYMENT_TEST ||
    process.env.MONGODB_URI ||
    "mongodb://127.0.0.1:27017/lazarus-monitor-deployment-test";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key";
process.env.JWT_EXPIRES_IN = "1d";

const app = require("../src/app");
const { connectDatabase, disconnectDatabase } = require("../src/config/database");
const User = require("../src/models/user.model");
const { Monitor } = require("../src/models/monitor.model");
const { Incident } = require("../src/models/incident.model");
const { Deployment } = require("../src/models/deployment.model");
const probeService = require("../service/monitor.service");

let server;
let baseUrl;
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

const createUserAndToken = async (suffix) => {
    const res = await request("/api/auth/register", {
        method: "POST",
        body: {
            name: `Deploy User ${suffix}`,
            email: `deploy-${suffix}@example.com`,
            password: "Password123!"
        }
    });
    assert.equal(res.status, 201);
    return {
        userId: res.data.data.user.id || res.data.data.user._id,
        token: res.data.data.token
    };
};

test.before(async () => {
    await connectDatabase(DB_URI);
    await Promise.all([
        User.syncIndexes(),
        Monitor.syncIndexes(),
        Incident.syncIndexes(),
        Deployment.syncIndexes()
    ]);
    await Promise.all([
        User.deleteMany({}),
        Monitor.deleteMany({}),
        Incident.deleteMany({}),
        Deployment.deleteMany({})
    ]);

    probeService.monitorUrl = async () => ({
        isUp: true,
        statusCode: 200,
        responseTime: 35,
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
    probeService.monitorUrl = originalMonitorUrl;
    if (server) {
        await new Promise((resolve) => server.close(resolve));
    }
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
});

test("1, 2 & 3. Deleting a Monitor deletes all its Deployments while leaving other Monitors' Deployments untouched", async () => {
    const { userId, token } = await createUserAndToken("1");

    const monARes = await request("/api/monitors", {
        method: "POST",
        token,
        body: { name: "Monitor A", url: "https://a.example.com/health" }
    });
    assert.equal(monARes.status, 201);
    const monAId = monARes.data.data.monitor._id;

    const monBRes = await request("/api/monitors", {
        method: "POST",
        token,
        body: { name: "Monitor B", url: "https://b.example.com/health" }
    });
    assert.equal(monBRes.status, 201);
    const monBId = monBRes.data.data.monitor._id;

    await Deployment.create([
        {
            monitorId: monAId,
            userId,
            renderServiceId: "srv-a",
            deploymentType: "AUTO_HEALING",
            triggerStatusCode: 503
        },
        {
            monitorId: monAId,
            userId,
            renderServiceId: "srv-a",
            deploymentType: "MANUAL",
            status: "COMPLETED",
            result: "SUCCESS"
        },
        {
            monitorId: monBId,
            userId,
            renderServiceId: "srv-b",
            deploymentType: "AUTO_HEALING",
            triggerStatusCode: 500
        }
    ]);

    assert.equal(await Deployment.countDocuments({ monitorId: monAId }), 2);
    assert.equal(await Deployment.countDocuments({ monitorId: monBId }), 1);

    const delRes = await request(`/api/monitors/${monAId}`, {
        method: "DELETE",
        token
    });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.success, true);

    assert.equal(await Monitor.findById(monAId), null);
    assert.equal(await Deployment.countDocuments({ monitorId: monAId }), 0);
    assert.equal(await Deployment.countDocuments({ monitorId: monBId }), 1);
});

test("4. Deleting an individual Deployment leaves its Monitor and Incident intact", async () => {
    const { userId, token } = await createUserAndToken("4");

    const monRes = await request("/api/monitors", {
        method: "POST",
        token,
        body: { name: "Monitor Keep", url: "https://keep.example.com" }
    });
    assert.equal(monRes.status, 201);
    const monitorId = monRes.data.data.monitor._id;

    let incident = await Incident.findOne({ monitorId, status: "OPEN" });
    if (!incident) {
        incident = await Incident.create({
            monitorId,
            status: "OPEN",
            cause: "HTTP 503",
            startedAt: new Date()
        });
    }

    const deployment = await Deployment.create({
        monitorId,
        incidentId: incident._id,
        userId,
        renderServiceId: "srv-keep",
        deploymentType: "AUTO_HEALING",
        triggerStatusCode: 503
    });

    await Deployment.findOneAndDelete({ _id: deployment._id, userId });

    assert.equal(await Deployment.findById(deployment._id), null);
    assert.ok(await Monitor.findById(monitorId));
    assert.ok(await Incident.findById(incident._id));
});

test("5. Disabling a Monitor preserves its Deployment history", async () => {
    const { userId, token } = await createUserAndToken("5");

    const monRes = await request("/api/monitors", {
        method: "POST",
        token,
        body: { name: "Monitor Disable", url: "https://disable.example.com" }
    });
    assert.equal(monRes.status, 201);
    const monitorId = monRes.data.data.monitor._id;

    await Deployment.create({
        monitorId,
        userId,
        renderServiceId: "srv-disable",
        deploymentType: "MANUAL",
        status: "COMPLETED",
        result: "SUCCESS"
    });

    const patchRes = await request(`/api/monitors/${monitorId}`, {
        method: "PATCH",
        token,
        body: { isActive: false }
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.data.data.isActive, false);

    assert.equal(await Deployment.countDocuments({ monitorId }), 1);
});

test("6. Deployment schema rejects invalid enum values and invalid references, and defines expected indexes", async () => {
    const validId = new mongoose.Types.ObjectId();

    await assert.rejects(
        Deployment.create({
            monitorId: validId,
            userId: validId,
            provider: "HEROKU",
            renderServiceId: "srv-1",
            deploymentType: "AUTO_HEALING"
        }),
        /Invalid deployment provider/
    );

    await assert.rejects(
        Deployment.create({
            monitorId: validId,
            userId: validId,
            renderServiceId: "srv-1",
            deploymentType: "SCHEDULED"
        }),
        /Invalid deployment type/
    );

    await assert.rejects(
        Deployment.create({
            monitorId: validId,
            userId: validId,
            renderServiceId: "srv-1",
            deploymentType: "MANUAL",
            status: "UNKNOWN_STATUS"
        }),
        /Invalid deployment status/
    );

    await assert.rejects(
        Deployment.create({
            monitorId: validId,
            userId: validId,
            renderServiceId: "srv-1",
            deploymentType: "MANUAL",
            result: "MAYBE"
        }),
        /Invalid deployment result/
    );

    await assert.rejects(
        Deployment.create({
            monitorId: validId,
            userId: validId,
            renderServiceId: "srv-1",
            deploymentType: "MANUAL",
            resumeStatus: "PAUSED"
        }),
        /Invalid resume status/
    );

    await assert.rejects(
        Deployment.create({
            monitorId: "not-an-object-id",
            userId: validId,
            renderServiceId: "srv-1",
            deploymentType: "MANUAL"
        }),
        /Cast to ObjectId failed/
    );

    await assert.rejects(
        Deployment.create({
            monitorId: validId,
            userId: "bad-user-id",
            renderServiceId: "srv-1",
            deploymentType: "MANUAL"
        }),
        /Cast to ObjectId failed/
    );

    await assert.rejects(
        Deployment.create({
            monitorId: validId,
            incidentId: "bad-incident-id",
            userId: validId,
            renderServiceId: "srv-1",
            deploymentType: "MANUAL"
        }),
        /Cast to ObjectId failed/
    );

    const indexes = await Deployment.collection.indexes();
    const indexKeys = indexes.map((idx) => JSON.stringify(idx.key));
    assert.ok(indexKeys.includes(JSON.stringify({ monitorId: 1, createdAt: -1 })));
    assert.ok(indexKeys.includes(JSON.stringify({ incidentId: 1 })));
    assert.ok(indexKeys.includes(JSON.stringify({ userId: 1, createdAt: -1 })));
    assert.ok(indexKeys.includes(JSON.stringify({ renderDeploymentId: 1 })));
    assert.ok(
        indexKeys.includes(JSON.stringify({ monitorId: 1, deploymentType: 1, createdAt: -1 }))
    );
});

test("7. Ownership checks prevent another user from deleting a Monitor and its Deployments", async () => {
    const owner = await createUserAndToken("7a");
    const attacker = await createUserAndToken("7b");

    const monRes = await request("/api/monitors", {
        method: "POST",
        token: owner.token,
        body: { name: "Owner Monitor", url: "https://owner.example.com" }
    });
    assert.equal(monRes.status, 201);
    const monitorId = monRes.data.data.monitor._id;

    await Deployment.create({
        monitorId,
        userId: owner.userId,
        renderServiceId: "srv-owner",
        deploymentType: "MANUAL"
    });

    const delRes = await request(`/api/monitors/${monitorId}`, {
        method: "DELETE",
        token: attacker.token
    });
    assert.equal(delRes.status, 404);
    assert.equal(delRes.data.success, false);

    assert.ok(await Monitor.findById(monitorId));
    assert.equal(await Deployment.countDocuments({ monitorId }), 1);
});

test("8. Deletion failure aborts before Monitor removal so inconsistent state is not reported as success", async () => {
    const { userId, token } = await createUserAndToken("8");

    const monRes = await request("/api/monitors", {
        method: "POST",
        token,
        body: { name: "Monitor Failure Test", url: "https://fail-del.example.com" }
    });
    assert.equal(monRes.status, 201);
    const monitorId = monRes.data.data.monitor._id;

    await Deployment.create({
        monitorId,
        userId,
        renderServiceId: "srv-fail",
        deploymentType: "AUTO_HEALING",
        triggerStatusCode: 500
    });

    const originalDeleteMany = Deployment.deleteMany;
    Deployment.deleteMany = async () => {
        throw new Error("Simulated deployment deletion failure");
    };

    try {
        const delRes = await request(`/api/monitors/${monitorId}`, {
            method: "DELETE",
            token
        });
        assert.equal(delRes.status, 500);
        assert.equal(delRes.data.success, false);
    } finally {
        Deployment.deleteMany = originalDeleteMany;
    }

    assert.ok(await Monitor.findById(monitorId));
    assert.equal(await Deployment.countDocuments({ monitorId }), 1);
});
