import multer from "multer";
import ApiError from "../utils/apiError.js";

/**
 * Global Express error-handling middleware.
 * Normalizes ApiError, Multer upload errors, JSON syntax errors, and PostgreSQL errors into JSON.
 */
const errorMiddleware = (err, req, res, next) => {
    if (res.headersSent) {
        return next(err);
    }

    let statusCode = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
    let message = err?.message || "Internal server error";
    const errors = Array.isArray(err?.errors) ? err.errors : [];

    if (err instanceof multer.MulterError) {
        statusCode = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
        if (err.code === "LIMIT_FILE_SIZE") {
            message = "Uploaded file exceeds the maximum allowed size";
        }
    } else if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
        statusCode = 400;
        message = "Invalid JSON request payload";
    } else if (err?.code === "23505") {
        statusCode = 409;
        message = "A record with this value already exists";
    } else if (err?.code === "22P02") {
        statusCode = 400;
        message = "Invalid input syntax";
    } else if (!(err instanceof ApiError) && statusCode === 500) {
        console.error(`[${req.method} ${req.originalUrl}] Unhandled error:`, err);
        if (process.env.NODE_ENV === "production") {
            message = "Internal server error";
        }
    }

    return res.status(statusCode).json({
        success: false,
        statusCode,
        message,
        errors,
        data: null,
    });
};

export { errorMiddleware };
export default errorMiddleware;
