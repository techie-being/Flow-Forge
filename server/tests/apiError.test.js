import test from "node:test";
import assert from "node:assert/strict";
import multer from "multer";
import ApiError from "../src/utils/apiError.js";
import ApiResponse from "../src/utils/apiResponse.js";
import { errorMiddleware } from "../src/middlewares/error.middlewares.js";

function createMockRes() {
    return {
        headersSent: false,
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        },
    };
}

test("ApiError defaults success to boolean false", () => {
    const err = new ApiError(400, "Invalid input");
    assert.equal(err.statusCode, 400);
    assert.equal(err.message, "Invalid input");
    assert.strictEqual(err.success, false);
    assert.deepEqual(err.errors, []);
});

test("ApiResponse sets success based on statusCode", () => {
    const ok = new ApiResponse(201, { id: 1 }, "Created");
    assert.strictEqual(ok.success, true);
    assert.deepEqual(ok.data, { id: 1 });
});

test("errorMiddleware formats ApiError into JSON", () => {
    const req = { method: "GET", originalUrl: "/api/v1/tasks/0" };
    const res = createMockRes();
    errorMiddleware(new ApiError(404, "Task not found"), req, res, () => {});

    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.body, {
        success: false,
        statusCode: 404,
        message: "Task not found",
        errors: [],
        data: null,
    });
});

test("errorMiddleware maps Multer LIMIT_FILE_SIZE to 413 JSON", () => {
    const req = { method: "POST", originalUrl: "/api/v1/tasks" };
    const res = createMockRes();
    const err = new multer.MulterError("LIMIT_FILE_SIZE");
    errorMiddleware(err, req, res, () => {});

    assert.equal(res.statusCode, 413);
    assert.strictEqual(res.body.success, false);
    assert.match(res.body.message, /maximum allowed size/i);
});

test("errorMiddleware maps PostgreSQL unique constraint 23505 to 409 JSON", () => {
    const req = { method: "POST", originalUrl: "/api/v1/users/register" };
    const res = createMockRes();
    const err = Object.assign(new Error("duplicate key"), { code: "23505" });
    errorMiddleware(err, req, res, () => {});

    assert.equal(res.statusCode, 409);
    assert.strictEqual(res.body.success, false);
});
