
import { pool } from "../db/db.js";
import redisConnection from "../config/redis.js";

const healthCheck = async (req, res) => {
    const services = {
        api: "up",
        database: "down",
        redis: "down",
    };

    try {
        await pool.query("SELECT 1");
        services.database = "up";
    } catch (error) {
        console.error("Database health check failed:", error.message);
    }

    try {
        const pong = await redisConnection.ping();
        if (pong === "PONG") {
            services.redis = "up";
        }
    } catch (error) {
        console.error("Redis health check failed:", error.message);
    }

    const allHealthy = services.database === "up" && services.redis === "up";

    return res.status(allHealthy ? 200 : 503).json({
        success: allHealthy,
        message: allHealthy ? "FlowForge is healthy" : "FlowForge is unhealthy",
        services,
    });
};

export { healthCheck };




