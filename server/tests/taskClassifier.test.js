import test from "node:test";
import assert from "node:assert/strict";
import classifyTask from "../src/orchestrator/taskClassifier.js";

test("classifyTask falls back to rules when GEMINI_API_KEY is unset", async () => {
    const previousKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;

    try {
        const summaryTask = await classifyTask("Please summarize this research paper urgently");
        assert.equal(summaryTask.taskType, "summarization");
        assert.equal(summaryTask.priority, "high");
        assert.equal(summaryTask.analysisMethod, "rules");

        const extractTask = await classifyTask("Extract invoice totals, low priority");
        assert.equal(extractTask.taskType, "data_extraction");
        assert.equal(extractTask.priority, "low");
        assert.equal(extractTask.analysisMethod, "rules");

        const translateTask = await classifyTask("Translate the contract to French");
        assert.equal(translateTask.taskType, "translation");
        assert.equal(translateTask.priority, "medium");

        const emptyTask = await classifyTask("");
        assert.equal(emptyTask.taskType, "general");
        assert.equal(emptyTask.analysisMethod, "rules");
    } finally {
        if (previousKey !== undefined) {
            process.env.GEMINI_API_KEY = previousKey;
        }
    }
});
