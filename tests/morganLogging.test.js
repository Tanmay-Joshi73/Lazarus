const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const express = require("express");
const morgan = require("morgan");

const app = require("../src/app");

const captureStdoutDuring = async (fn) => {
    const chunks = [];
    const originalWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk, encoding, cb) => {
        chunks.push(typeof chunk === "string" ? chunk : chunk.toString("utf8"));
        if (typeof encoding === "function") encoding();
        else if (typeof cb === "function") cb();
        return true;
    };
    try {
        await fn();
    } finally {
        process.stdout.write = originalWrite;
    }
    return chunks.join("");
};

test("Morgan logs GET 200, POST 400/401, 404 unknown routes, and redacts sensitive data", async () => {
    let server;
    let baseUrl;

    await new Promise((resolve) => {
        server = http.createServer(app);
        server.listen(0, "127.0.0.1", () => {
            const { port } = server.address();
            baseUrl = `http://127.0.0.1:${port}`;
            resolve();
        });
    });

    try {
        const logs = await captureStdoutDuring(async () => {
            // 1. Successful GET 200
            const r1 = await fetch(`${baseUrl}/`);
            assert.equal(r1.status, 200);

            // 2. Unauthorized GET 401 with Authorization header (must NOT leak JWT)
            const r2 = await fetch(`${baseUrl}/api/monitors`, {
                headers: { Authorization: "Bearer super-secret-jwt-token-12345" }
            });
            assert.equal(r2.status, 401);

            // 3. Malformed JSON POST 400
            const r3 = await fetch(`${baseUrl}/api/auth/login`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Cookie: "session=secret-cookie-999"
                },
                body: "{bad-json"
            });
            assert.equal(r3.status, 400);

            // 4. POST with password in body + sensitive query param (fails validation 400; must NOT leak)
            const r4 = await fetch(
                `${baseUrl}/api/auth/login?token=secretQueryToken&apiKey=rnd_secret_999&page=2`,
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        email: "not-an-email",
                        password: "MyTopSecretPassword!"
                    })
                }
            );
            assert.equal(r4.status, 400);

            // 5. Unknown route 404
            const r5 = await fetch(`${baseUrl}/api/non-existent-route`);
            assert.equal(r5.status, 404);
        });

        assert.match(logs, /GET \//);
        assert.match(logs, /200/);
        assert.match(logs, /GET \/api\/monitors/);
        assert.match(logs, /401/);
        assert.match(logs, /POST \/api\/auth\/login/);
        assert.match(logs, /400/);
        assert.match(logs, /GET \/api\/non-existent-route/);
        assert.match(logs, /404/);

        // Sensitive query params redacted, normal query params preserved
        assert.match(logs, /token=%5BREDACTED%5D/);
        assert.match(logs, /apiKey=%5BREDACTED%5D/);
        assert.match(logs, /page=2/);

        // Sensitive headers & body values must NEVER appear
        assert.equal(logs.includes("super-secret-jwt-token-12345"), false);
        assert.equal(logs.includes("secret-cookie-999"), false);
        assert.equal(logs.includes("MyTopSecretPassword!"), false);
        assert.equal(logs.includes("secretQueryToken"), false);
        assert.equal(logs.includes("rnd_secret_999"), false);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});

test("Morgan handles 500 errors, slow requests, early-aborted requests, and production combined format", async () => {
    const testApp = express();
    const capturedProd = [];
    testApp.use(
        morgan("combined", {
            stream: { write: (msg) => capturedProd.push(msg) }
        })
    );

    testApp.get("/ok-post-check", (_req, res) => res.status(200).json({ ok: true }));
    testApp.post("/created", (_req, res) => res.status(201).json({ created: true }));
    testApp.get("/slow", (_req, res) => {
        setTimeout(() => {
            if (!res.headersSent) res.status(200).json({ slow: true });
        }, 60);
    });
    testApp.get("/abort-early", (_req, res) => {
        setTimeout(() => {
            if (!res.writableEnded) res.status(200).end();
        }, 200);
    });
    testApp.get("/boom", () => {
        throw new Error("Simulated 500 error");
    });
    testApp.use((err, _req, res, _next) => {
        res.status(500).json({ success: false, message: err.message });
    });

    let server;
    let baseUrl;
    await new Promise((resolve) => {
        server = http.createServer(testApp);
        server.listen(0, "127.0.0.1", () => {
            const { port } = server.address();
            baseUrl = `http://127.0.0.1:${port}`;
            resolve();
        });
    });

    try {
        const postRes = await fetch(`${baseUrl}/created`, { method: "POST" });
        assert.equal(postRes.status, 201);

        const slowRes = await fetch(`${baseUrl}/slow`);
        assert.equal(slowRes.status, 200);

        const boomRes = await fetch(`${baseUrl}/boom`);
        assert.equal(boomRes.status, 500);

        // Early abort before response completes
        const controller = new AbortController();
        setTimeout(() => controller.abort(), 25);
        await assert.rejects(
            fetch(`${baseUrl}/abort-early`, { signal: controller.signal })
        );
        await new Promise((r) => setTimeout(r, 250));

        const joined = capturedProd.join("");
        assert.match(joined, /"POST \/created HTTP\/1\.1" 201/);
        assert.match(joined, /"GET \/slow HTTP\/1\.1" 200/);
        assert.match(joined, /"GET \/boom HTTP\/1\.1" 500/);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});
