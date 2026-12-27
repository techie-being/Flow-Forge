
import { createRequire } from "node:module";
import { generateText } from "../services/ai.service.js";

const require = createRequire(import.meta.url);
const pdfParse = require("pdf-parse");

const discoverPdfSections = async (fileUrl) => {
  if (!fileUrl) {
    throw new Error("PDF file URL is missing");
  }

  // 1. Download the parent PDF
  const response = await fetch(fileUrl, {
    signal: AbortSignal.timeout(30000),
  });

  if (!response.ok) {
    throw new Error(`Failed to download PDF: ${response.status}`);
  }

  const arrayBuffer = await response.arrayBuffer();
  const pdfBuffer = Buffer.from(arrayBuffer);

  // 2. Extract PDF text
  const pdfData = await pdfParse(pdfBuffer);
  const extractedText = pdfData.text?.trim();

  if (!extractedText) {
    throw new Error("No readable text found in the PDF");
  }

  // 3. Ask AI to identify major section headings
  const textForAI = extractedText.slice(0, 24000);

  const aiResponse = await generateText(
    `Identify 2 to 5 major section headings in the following PDF text.

Return only valid JSON in this exact structure:
{
  "sections": [
    {
      "title": "Short section title",
      "heading": "Exact heading text copied from the PDF"
    }
  ]
}

Rules:
- The heading must appear in the source text.
- Copy the heading exactly as it appears.
- Do not invent headings.
- Return sections in document order.
- Do not return summaries or explanations.

PDF text:
${textForAI}`,
    {
      temperature: 0.1,
      maxOutputTokens: 1024,
    },
  );

  // 4. Parse AI response
  let parsedResponse;

  try {
    const cleanedResponse = aiResponse
      .replace(/```json/gi, "")
      .replace(/```/g, "")
      .trim();

    parsedResponse = JSON.parse(cleanedResponse);
  } catch {
    throw new Error("AI returned invalid section discovery JSON");
  }

  const headings = parsedResponse.sections;

  if (!Array.isArray(headings)) {
    throw new Error("AI returned an invalid sections array");
  }

  if (headings.length === 0) {
    return {
      totalPages: pdfData.numpages,
      sections: [],
    };
  }

  // 5. Match AI headings against original PDF text
  const matchedHeadings = headings
    .map((section) => {
      const heading = section.heading?.trim();

      if (!heading) return null;

      const headingIndex = extractedText
        .toLowerCase()
        .indexOf(heading.toLowerCase());

      if (headingIndex === -1) return null;

      return {
        title: section.title?.trim() || heading,
        heading,
        startIndex: headingIndex,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.startIndex - b.startIndex);

  if (matchedHeadings.length === 0) {
    return {
      totalPages: pdfData.numpages,
      sections: [],
    };
  }

  // 6. Build section text from original PDF text
  const sections = matchedHeadings.map((section, index) => {
    const nextSection = matchedHeadings[index + 1];

    const endIndex = nextSection
      ? nextSection.startIndex
      : extractedText.length;

    return {
      title: section.title,
      heading: section.heading,
      sectionText: extractedText
        .slice(section.startIndex, endIndex)
        .trim(),
    };
  });

  // 7. Validate meaningful section content
  const validSections = sections.filter((section) => {
    const contentAfterHeading = section.sectionText
      .slice(section.heading.length)
      .trim();

    const isValid = contentAfterHeading.length >= 100;

    console.log(
      `[SECTION VALIDATION] ${section.title}: ${contentAfterHeading.length} characters ${
        isValid ? "ACCEPTED" : "REJECTED"
      }`,
    );

    return isValid;
  });

  console.log(
    `PDF section discovery completed: ${validSections.length} meaningful sections found`,
  );

  // 8. Return even if only one section is valid.
  // The orchestrator handles single-worker fallback.
  return {
    totalPages: pdfData.numpages,
    sections: validSections,
  };
};

export default discoverPdfSections;
