const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const mongoose = require("mongoose");

const DB_URI =
    process.env.MONGODB_URI_INTEGRATIONS_TEST ||
    "mongodb://127.0.0.1:27017/lazarus-monitor-integrations-test";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key";
process.env.JWT_EXPIRES_IN = "1d";
process.env.ENCRYPTION_KEY = process.env.ENCRYPTION_KEY || "lazarus-test-encryption-key-32bytes";

const app = require("../src/app");
const { connectDatabase, disconnectDatabase } = require("../src/config/database");
const User = require("../src/models/user.model");
const { IntegrationKey } = require("../src/models/integrationKey.model");
const renderService = require("../src/services/render.service");
const { encryptSecret, decryptSecret } = require("../src/utils/encryption.utils");

let server;
let baseUrl;
const originalVerifyRenderApiKey = renderService.verifyRenderApiKey;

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
    renderService.verifyRenderApiKey = originalVerifyRenderApiKey;
    if (server) {
        await new Promise((resolve) => server.close(resolve));
    }
    await mongoose.connection.dropDatabase();
    await disconnectDatabase();
});

test("AES-256-GCM encryption round-trip and tamper detection", () => {
    const rawKey = "rnd_live_1234567890abcdefWXYZ";
    const enc1 = encryptSecret(rawKey);
    const enc2 = encryptSecret(rawKey);

    assert.notEqual(enc1.iv, enc2.iv);
    assert.notEqual(enc1.encryptedKey, rawKey);
    assert.equal(enc1.last4, "WXYZ");
    assert.equal(decryptSecret(enc1), rawKey);

    // Tampered authTag must throw
    assert.throws(() =>
        decryptSecret({
            encryptedKey: enc1.encryptedKey,
            iv: enc1.iv,
            authTag: "00".repeat(16)
        })
    );
});

test("IntegrationKey API: verify, add encrypted key, masked GET, re-verify, and cross-user isolation", async () => {
    const regA = await request("/api/auth/register", {
        method: "POST",
        body: { name: "User A", email: "int.a@example.com", password: "password123" }
    });
    const tokenA = regA.data.data.token;

    const regB = await request("/api/auth/register", {
        method: "POST",
        body: { name: "User B", email: "int.b@example.com", password: "password123" }
    });
    const tokenB = regB.data.data.token;

    // 1. Verify raw key endpoint (invalid key)
    renderService.verifyRenderApiKey = async () => ({
        valid: false,
        status: "INVALID",
        ownerId: null,
        message: "Render rejected the API key as invalid or unauthorized"
    });

    const verifyBad = await request("/api/integrations/verify", {
        method: "POST",
        token: tokenA,
        body: { provider: "render", apiKey: "rnd_invalid_0000" }
    });
    assert.equal(verifyBad.status, 200);
    assert.equal(verifyBad.data.data.valid, false);
    assert.equal(verifyBad.data.data.status, "INVALID");

    // 2. Adding an invalid key is rejected (400)
    const addBad = await request("/api/integrations", {
        method: "POST",
        token: tokenA,
        body: { label: "Bad Render", provider: "render", apiKey: "rnd_invalid_0000" }
    });
    assert.equal(addBad.status, 400);

    // 3. Verify & add a valid key
    renderService.verifyRenderApiKey = async () => ({
        valid: true,
        status: "VALID",
        ownerId: "own-render-123",
        message: "Render API key verified"
    });

    const verifyGood = await request("/api/integrations/verify", {
        method: "POST",
        token: tokenA,
        body: { provider: "render", apiKey: "rnd_valid_secret_9876" }
    });
    assert.equal(verifyGood.status, 200);
    assert.equal(verifyGood.data.data.valid, true);
    assert.equal(verifyGood.data.data.ownerId, "own-render-123");

    const addGood = await request("/api/integrations", {
        method: "POST",
        token: tokenA,
        body: { label: "Prod Render", provider: "render", apiKey: "rnd_valid_secret_9876" }
    });
    assert.equal(addGood.status, 201);
    assert.equal(addGood.data.data.last4, "9876");
    assert.equal(addGood.data.data.maskedKey, "••••9876");
    assert.equal(addGood.data.data.status, "VALID");
    assert.equal(addGood.data.data.ownerId, "own-render-123");
    assert.equal(addGood.data.data.encryptedKey, undefined);
    assert.equal(addGood.data.data.iv, undefined);
    assert.equal(addGood.data.data.authTag, undefined);

    const integrationId = addGood.data.data.id;

    // Confirm DB stores encrypted fields (not plaintext)
    const dbRecord = await IntegrationKey.findById(integrationId).select(
        "+encryptedKey +iv +authTag"
    );
    assert.ok(dbRecord.encryptedKey);
    assert.ok(dbRecord.iv);
    assert.ok(dbRecord.authTag);
    assert.notEqual(dbRecord.encryptedKey, "rnd_valid_secret_9876");

    // 4. GET /api/integrations returns only masked last4
    const listA = await request("/api/integrations", { token: tokenA });
    assert.equal(listA.status, 200);
    assert.equal(listA.data.data.length, 1);
    assert.equal(listA.data.data[0].last4, "9876");
    assert.equal(listA.data.data[0].maskedKey, "••••9876");
    assert.equal(listA.data.data[0].encryptedKey, undefined);
    assert.equal(listA.data.data[0].iv, undefined);
    assert.equal(listA.data.data[0].authTag, undefined);

    // 5. Re-verify stored key when revoked -> updates status to INVALID
    renderService.verifyRenderApiKey = async (decrypted) => {
        assert.equal(decrypted, "rnd_valid_secret_9876");
        return { valid: false, status: "INVALID", ownerId: null };
    };
    const reverify = await request(`/api/integrations/${integrationId}/verify`, {
        method: "POST",
        token: tokenA
    });
    assert.equal(reverify.status, 200);
    assert.equal(reverify.data.data.valid, false);
    assert.equal(reverify.data.data.status, "INVALID");

    // 6. Update label & rotate API key (PATCH /api/integrations/:id)
    renderService.verifyRenderApiKey = async () => ({
        valid: true,
        status: "VALID",
        ownerId: "own-render-456"
    });
    const patchGood = await request(`/api/integrations/${integrationId}`, {
        method: "PATCH",
        token: tokenA,
        body: { label: "Rotated Render", apiKey: "rnd_rotated_key_4321" }
    });
    assert.equal(patchGood.status, 200);
    assert.equal(patchGood.data.data.label, "Rotated Render");
    assert.equal(patchGood.data.data.last4, "4321");
    assert.equal(patchGood.data.data.status, "VALID");
    assert.equal(patchGood.data.data.encryptedKey, undefined);

    // 7. Cross-user isolation
    const listB = await request("/api/integrations", { token: tokenB });
    assert.equal(listB.status, 200);
    assert.equal(listB.data.data.length, 0);

    const patchB = await request(`/api/integrations/${integrationId}`, {
        method: "PATCH",
        token: tokenB,
        body: { label: "Hijack" }
    });
    assert.equal(patchB.status, 404);

    const verifyB = await request(`/api/integrations/${integrationId}/verify`, {
        method: "POST",
        token: tokenB
    });
    assert.equal(verifyB.status, 404);

    const deleteB = await request(`/api/integrations/${integrationId}`, {
        method: "DELETE",
        token: tokenB
    });
    assert.equal(deleteB.status, 404);

    // Owner can delete
    const deleteA = await request(`/api/integrations/${integrationId}`, {
        method: "DELETE",
        token: tokenA
    });
    assert.equal(deleteA.status, 200);
});

