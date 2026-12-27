import { Router } from "express";

import {
    registerWorker,
    getAllWorkers,
    getWorkerById,
    updateWorkerStatus,
} from "../controllers/worker.controllers.js";
import { verifyJwt } from "../middlewares/auth.middleware.js";

const workerRouter = Router();

workerRouter.use(verifyJwt);

workerRouter.post("/register", registerWorker);
workerRouter.get("/get-all", getAllWorkers);
workerRouter.get("/by/:id", getWorkerById);
workerRouter.patch("/status/:id", updateWorkerStatus);

export default workerRouter;