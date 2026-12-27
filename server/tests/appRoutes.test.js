import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import app from "../app.js";
import { pool } from "../src/db/db.js";
import redisConnection from "../src/config/redis.js";
import taskQueue from "../src/queues/task.queue.js";

let server;
let baseUrl;

before(async () => {
    await new Promise((resolve) => {
        server = http.createServer(app);
        server.listen(0, "127.0.0.1", () => {
            const { port } = server.address();
            baseUrl = `http://127.0.0.1:${port}`;
            resolve();
        });
    });
});

after(async () => {
    if (server) {
        await new Promise((resolve) => server.close(resolve));
    }
    await taskQueue.close().catch(() => {});
    redisConnection.disconnect();
    await pool.end().catch(() => {});
});

test("unknown API routes return JSON 404 instead of HTML", async () => {
    const res = await fetch(`${baseUrl}/api/v1/does-not-exist`);
    assert.equal(res.status, 404);
    assert.match(res.headers.get("content-type") || "", /application\/json/i);
    const body = await res.json();
    assert.strictEqual(body.success, false);
    assert.match(body.message, /Route not found/);
});

test("unauthenticated worker routes reject with 401 JSON", async () => {
    const res = await fetch(`${baseUrl}/api/v1/workers/get-all`);
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.strictEqual(body.success, false);

    const patchRes = await fetch(`${baseUrl}/api/v1/workers/status/1`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "offline" }),
    });
    assert.equal(patchRes.status, 401);
});

test("unauthenticated task creation rejects with 401 JSON", async () => {
    const res = await fetch(`${baseUrl}/api/v1/tasks`, { method: "POST" });
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.strictEqual(body.success, false);
});

test("CORS allows http://localhost:5173 origin with credentials", async () => {
    const res = await fetch(`${baseUrl}/api/v1/users/login`, {
        method: "OPTIONS",
        headers: {
            Origin: "http://localhost:5173",
            "Access-Control-Request-Method": "POST",
        },
    });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get("access-control-allow-origin"), "http://localhost:5173");
    assert.equal(res.headers.get("access-control-allow-credentials"), "true");
});
