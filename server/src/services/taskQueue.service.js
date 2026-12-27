
import taskQueue from "../queues/task.queue.js";

const addTaskJob = async (taskId) => {
    const jobId = `task-${taskId}`;
    const existingJob = await taskQueue.getJob(jobId);

    if (existingJob) {
        const [isCompleted, isFailed] = await Promise.all([
            existingJob.isCompleted(),
            existingJob.isFailed(),
        ]);

        if (isCompleted || isFailed) {
            await existingJob.remove();
        }
    }

    return await taskQueue.add(
        "process-task",
        { taskId },
        {
            jobId,
            attempts: 5,
            backoff: {
                type: "exponential",
                delay: 5000,
            },
            removeOnComplete: { count: 100 },
            removeOnFail: { count: 200 },
        }
    );
};

export default addTaskJob;
