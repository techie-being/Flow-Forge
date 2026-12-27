import { Queue } from "bullmq";
import redisConnection from "../config/redis.js";

const workerQueues = new Map();

const getWorkerQueue = (workerId) => {
  const queueName = `worker-${workerId}-queue`;

  // Reuse an existing queue instance
  if (workerQueues.has(queueName)) {
    return workerQueues.get(queueName);
  }

  const queue = new Queue(queueName, {
    connection: redisConnection,
  });

  workerQueues.set(queueName, queue);

  return queue;
};

// Add a task to the selected worker's queue
const addJobToWorker = async (workerId, taskId, priority) => {
  const queue = getWorkerQueue(workerId);
  const jobId = `task-${taskId}`;

  const existingJob = await queue.getJob(jobId);
  if (existingJob) {
    const [isCompleted, isFailed] = await Promise.all([
      existingJob.isCompleted(),
      existingJob.isFailed(),
    ]);

    if (isCompleted || isFailed) {
      await existingJob.remove();
    }
  }

  const priorityMap = {
    high: 1,
    medium: 5,
    low: 10,
  };

  return await queue.add(
    "process-task",
    { taskId },
    {
      jobId,
      priority: priorityMap[priority] || 5,

      // Retry the task up to 3 times
      attempts: 3,

      // Wait longer between repeated failures
      backoff: {
        type: "exponential",
        delay: 1000,
      },

      removeOnComplete: { count: 100 },
      removeOnFail: { count: 200 },
    },
  );
};

// Close all worker queues
const closeWorkerQueues = async () => {
  for (const queue of workerQueues.values()) {
    await queue.close();
  }

  workerQueues.clear();
};

export { getWorkerQueue, addJobToWorker, closeWorkerQueues };
