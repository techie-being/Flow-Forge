import { createRequire } from "node:module";
import { generateText } from "../services/ai.service.js";
const require = createRequire(import.meta.url);
const pdfParse = require("pdf-parse");

const processTask = async (task) => {
  console.log(`Processing PDF task: ${task.id}`);

  // Process a child task containing a specific PDF section
  const payload = task.task_payload;

  if (payload?.operation === "summarize_section") {
    const { sectionTitle, sectionText } = payload;

    if (!sectionText?.trim()) {
      throw new Error("Section text is missing from subtask payload");
    }

    console.log(
      `[AI] Calling Gemini for section task ${task.id}: ${sectionTitle}`,
    );

    const summary = await generateText(
      `Summarize the following PDF section clearly and accurately.
Use concise bullet points.
Do not add information that is not present in the section.

Section title: ${sectionTitle}

Section text:
${sectionText}`,
      {
        temperature: 0.2,
        maxOutputTokens: 512,
      },
    );

    console.log(
      `\n========== AI SECTION SUMMARY: TASK ${task.id} ==========\n`,
    );

    console.log(summary);
    
    console.log(
      `\n========== END SECTION SUMMARY: TASK ${task.id} ==========\n`,
    );

    return {
      taskId: task.id,
      taskType: "pdf_processing",
      operation: "summarize_section",
      sectionTitle,
      summary,
      characterCount: sectionText.length,
      processedAt: new Date().toISOString(),
    };
  }

  if (!task.file_url) {
    throw new Error("PDF file URL is missing");
  }

  // Identify the requested PDF operation.
  const description = task.description?.toLowerCase() || "";

  let operation = "extract_text";

  if (/\b(summarize|summarise|summary|overview)\b/.test(description)) {
    operation = "summarize";
  }

  // Download the PDF.
  const response = await fetch(task.file_url, {
    signal: AbortSignal.timeout(30000),
  });

  if (!response.ok) {
    throw new Error(`Failed to download PDF: ${response.status}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  const pdfBuffer = Buffer.from(arrayBuffer);

  // Extract PDF text.
  const pdfData = await pdfParse(pdfBuffer);
  const extractedText = pdfData.text?.trim();

  if (!extractedText) {
    throw new Error("No readable text found in the PDF");
  }

  let summary = null;

  if (operation === "summarize") {
    const textForAI = extractedText.slice(0, 12000);

    console.log(`[AI] Calling Gemini for PDF task ${task.id}`);

    summary = await generateText(
      `Summarize the following PDF text clearly and accurately.
Use concise bullet points.
Do not add information that is not present in the text.

PDF text:
${textForAI}`,
      {
        temperature: 0.2,
        maxOutputTokens: 512,
      },
    );

    console.log(`[AI] Gemini response received for task ${task.id}`);

    console.log(`\n========== AI SUMMARY: TASK ${task.id} ==========\n`);
    console.log(summary);
    console.log(`\n========== END AI SUMMARY: TASK ${task.id} ==========\n`);
  }

  return {
    taskId: task.id,
    taskType: "pdf_processing",
    operation,
    fileName: task.file_name,
    totalPages: pdfData.numpages,

    extractedText: operation === "extract_text" ? extractedText : undefined,

    summary: operation === "summarize" ? summary : undefined,

    characterCount: extractedText.length,
    processedAt: new Date().toISOString(),
  };
};

export default processTask;
