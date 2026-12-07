
import { GoogleGenAI } from "@google/genai";

let aiClient;

const getAIClient = () => {
    const apiKey = process.env.GEMINI_API_KEY;

    if (!apiKey) {
        throw new Error("GEMINI_API_KEY is not configured");
    }

    // Initialize the client only once.
    if (!aiClient) {
        aiClient = new GoogleGenAI({
            apiKey,
        });
    }

    return aiClient;
};

const generateText = async (
    prompt,
    {
        model = process.env.GEMINI_MODEL || "gemini-3.8-flash",
        temperature = 0.2,
        maxOutputTokens = 1024,
    } = {}
) => {
    if (!prompt || typeof prompt !== "string") {
        throw new Error("A valid prompt is required");
    }

    const client = getAIClient();

    try {
        const response = await client.models.generateContent({
            model,
            contents: prompt,
            config: {
                temperature,
                maxOutputTokens,
            },
        });

        const generatedText = response.text?.trim();

        if (!generatedText) {
            throw new Error("Gemini returned an empty response");
        }

        return generatedText;
    } catch (error) {
        throw new Error(
            `AI text generation failed: ${error.message}`,
            { cause: error }
        );
    }
};

export { generateText };
