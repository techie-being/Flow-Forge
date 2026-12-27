import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";
import helmet from "helmet";

import healthRouter from "./src/routes/health.routes.js";
import taskRouter from "./src/routes/task.routes.js";
import userRouter from "./src/routes/user.routes.js";
import workerRouter from "./src/routes/worker.routes.js";
import ApiError from "./src/utils/apiError.js";
import { errorMiddleware } from "./src/middlewares/error.middlewares.js";

const app = express();

app.set("trust proxy", 1);

const normalizeOrigin = (value) => value.trim().replace(/\/+$/, "");

const configuredOrigins = [
    process.env.CORS_ORIGIN,
    process.env.LOCALHOST_FRONTEND_URL,
    ...(process.env.NODE_ENV !== "production"
        ? ["http://localhost:5173", "http://127.0.0.1:5173"]
        : []),
]
    .filter(Boolean)
    .flatMap((entry) => entry.split(","))
    .map(normalizeOrigin)
    .filter(Boolean);

const allowedOrigins = new Set(configuredOrigins);

app.use(cors({
    origin: (origin, callback) => {
        if (!origin || allowedOrigins.has(normalizeOrigin(origin))) {
            return callback(null, true);
        }
        return callback(new ApiError(403, "Origin not allowed by CORS"));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"]
}));

app.use(cookieParser());

app.use(helmet({
    contentSecurityPolicy: false
}));

app.use(express.json({ limit: "16kb" }));
app.use(express.urlencoded({ extended: true, limit: "16kb" }));

app.use("/api/v1/health", healthRouter);
app.use("/api/v1/tasks", taskRouter);
app.use("/api/v1/users", userRouter);
app.use("/api/v1/workers", workerRouter);

app.use((req, res, next) => {
    next(new ApiError(404, `Route not found: ${req.method} ${req.originalUrl}`));
});

app.use(errorMiddleware);

export default app;