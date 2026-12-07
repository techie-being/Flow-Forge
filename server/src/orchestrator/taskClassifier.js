
import { generateText } from "../services/ai.service.js";

const allowedTaskTypes = [
    "summarization",
    "data_extraction",
    "analysis",
    "translation",
    "question_answering",
    "general",
];

const allowedPriorities = ["low", "medium", "high"];

const allowedComplexities = ["low", "medium", "high"];

const allowedCapabilities = [
    "pdf_processing",
    "ai_processing",
    "translation",
    "question_answering",
    "general_processing",
];

const classifyWithRules = (description) => {
    const text = description.toLowerCase();

    let taskType = "general";
    let priority = "medium";

    if (
        text.includes("summarize") ||
        text.includes("summary") ||
        text.includes("summarise")
    ) {
        taskType = "summarization";
    } else if (
        text.includes("extract") ||
        text.includes("extraction")
    ) {
        taskType = "data_extraction";
    } else if (
        text.includes("analyze") ||
        text.includes("analysis") ||
        text.includes("analyse")
    ) {
        taskType = "analysis";
    } else if (
        text.includes("translate") ||
        text.includes("translation")
    ) {
        taskType = "translation";
    } else if (
        text.includes("question") ||
        text.includes("answer")
    ) {
        taskType = "question_answering";
    }

    if (
        text.includes("urgent") ||
        text.includes("immediately") ||
        text.includes("as soon as possible")
    ) {
        priority = "high";
    } else if (
        text.includes("low priority") ||
        text.includes("not urgent")
    ) {
        priority = "low";
    }

    return {
        taskType,
        priority,
        complexity: "medium",
        requiredCapabilities: ["general_processing"],
        isDecomposable: false,
        subtasks: [],
        analysisMethod: "rules",
    };
};

const classifyTask = async (description) => {
    if (!description || typeof description !== "string") {
        return classifyWithRules("");
    }

    try {
        const prompt = `
Analyze the user's task instruction for a distributed worker system.

Return ONLY a valid JSON object with these fields:
{
  "taskType": "summarization | data_extraction | analysis | translation | question_answering | general",
  "priority": "low | medium | high",
  "complexity": "low | medium | high",
  "requiredCapabilities": [],
  "isDecomposable": false,
  "subtasks": []
}

Rules:
- Identify the primary task type.
- Set priority to high only if the user explicitly indicates urgency.
- Set priority to low only if the user explicitly indicates low priority or says it is not urgent.
- Otherwise, use medium priority.
- Complexity describes estimated workload, not urgency.
- Choose requiredCapabilities only from:
  pdf_processing, ai_processing, translation,
  question_answering, general_processing.
- Set isDecomposable to true only when the instruction contains
  multiple meaningful, separable operations.
- Do not decompose a simple task into arbitrary pieces.
- If isDecomposable is false, return an empty subtasks array.
- If isDecomposable is true, return 2 to 5 subtasks.
- Each subtask must contain:
  "title": a short name,
  "description": a clear executable instruction,
  "requiredCapabilities": an array of allowed capabilities,
  "dependencies": an array of subtask numbers.
- Number subtasks starting from 1.
- Dependencies must refer only to earlier subtasks.
- Use an empty dependencies array when there is no dependency.
- Do not invent requirements.
- Analyze the instruction only. Do not claim the task has been executed.

User instruction:
${description}
`;

        const response = await generateText(prompt, {
            temperature: 0,
            maxOutputTokens: 1200,
        });

        const jsonMatch = response.match(/\{[\s\S]*\}/);

        if (!jsonMatch) {
            throw new Error("AI returned no JSON object");
        }

        const analysis = JSON.parse(jsonMatch[0]);

        if (!allowedTaskTypes.includes(analysis.taskType)) {
            throw new Error("AI returned an invalid task type");
        }

        if (!allowedPriorities.includes(analysis.priority)) {
            throw new Error("AI returned an invalid priority");
        }

        if (!allowedComplexities.includes(analysis.complexity)) {
            throw new Error("AI returned an invalid complexity");
        }

        if (typeof analysis.isDecomposable !== "boolean") {
            throw new Error("AI returned an invalid decomposability value");
        }

        const requiredCapabilities = Array.isArray(
            analysis.requiredCapabilities
        )
            ? analysis.requiredCapabilities.filter((capability) =>
                  allowedCapabilities.includes(capability)
              )
            : ["general_processing"];

        const subtasks = Array.isArray(analysis.subtasks)
            ? analysis.subtasks
            : [];

        if (analysis.isDecomposable) {
            if (subtasks.length < 2 || subtasks.length > 5) {
                throw new Error("AI returned an invalid subtask count");
            }

            subtasks.forEach((subtask, index) => {
                if (
                    typeof subtask.title !== "string" ||
                    !subtask.title.trim() ||
                    typeof subtask.description !== "string" ||
                    !subtask.description.trim() ||
                    !Array.isArray(subtask.requiredCapabilities) ||
                    !Array.isArray(subtask.dependencies)
                ) {
                    throw new Error("AI returned an invalid subtask structure");
                }

                const invalidCapability =
                    subtask.requiredCapabilities.some(
                        (capability) =>
                            !allowedCapabilities.includes(capability)
                    );

                if (invalidCapability) {
                    throw new Error(
                        "AI returned an invalid subtask capability"
                    );
                }

                const invalidDependency =
                    subtask.dependencies.some(
                        (dependency) =>
                            !Number.isInteger(dependency) ||
                            dependency < 1 ||
                            dependency > index
                    );

                if (invalidDependency) {
                    throw new Error(
                        "AI returned an invalid subtask dependency"
                    );
                }
            });
        } else if (subtasks.length !== 0) {
            throw new Error(
                "Non-decomposable task must have no subtasks"
            );
        }

        return {
            taskType: analysis.taskType,
            priority: analysis.priority,
            complexity: analysis.complexity,
            requiredCapabilities,
            isDecomposable: analysis.isDecomposable,
            subtasks,
            analysisMethod: "ai",
        };
    } catch (error) {
        console.error(
            "AI task analysis failed; using rule-based fallback:",
            error.message
        );

        return classifyWithRules(description);
    }
};

export default classifyTask;
