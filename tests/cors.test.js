const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");

const VERCEL_ORIGIN = "https://lazarus-pq2zk8ob7-tanmay-joshis-projects.vercel.app";
process.env.FRONTEND_URL = VERCEL_ORIGIN;

const app = require("../src/app");

let server;
let baseUrl;

test.before(async () => {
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
});

test("CORS allows configured FRONTEND_URL and localhost dev origin with credentials", async () => {
    const resVercel = await fetch(`${baseUrl}/`, {
        headers: { Origin: VERCEL_ORIGIN }
    });
    assert.equal(resVercel.status, 200);
    assert.equal(resVercel.headers.get("access-control-allow-origin"), VERCEL_ORIGIN);
    assert.equal(resVercel.headers.get("access-control-allow-credentials"), "true");

    const resLocal = await fetch(`${baseUrl}/`, {
        headers: { Origin: "http://localhost:5173" }
    });
    assert.equal(resLocal.status, 200);
    assert.equal(resLocal.headers.get("access-control-allow-origin"), "http://localhost:5173");
    assert.equal(resLocal.headers.get("access-control-allow-credentials"), "true");
});

test("CORS rejects unapproved origin without wildcard or reflection", async () => {
    const res = await fetch(`${baseUrl}/`, {
        headers: { Origin: "https://evil-attacker.example.com" }
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), null);
});

test("OPTIONS preflight returns 204 and expected CORS headers for /api/auth/login", async () => {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: "OPTIONS",
        headers: {
            Origin: VERCEL_ORIGIN,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "Content-Type, Authorization"
        }
    });

    assert.equal(res.status, 204);
    assert.equal(res.headers.get("access-control-allow-origin"), VERCEL_ORIGIN);
    assert.equal(res.headers.get("access-control-allow-credentials"), "true");
    const methods = res.headers.get("access-control-allow-methods") || "";
    assert.match(methods, /POST/);
    assert.match(methods, /OPTIONS/);
    const headers = res.headers.get("access-control-allow-headers") || "";
    assert.match(headers, /Content-Type/i);
    assert.match(headers, /Authorization/i);
});

