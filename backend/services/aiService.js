const { GoogleGenerativeAI } = require('@google/generative-ai');

// Use the current recommended model (override with GEMINI_MODEL in .env)
const MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

/**
 * Collect up to 5 Gemini API keys from the environment.
 * Supported formats:
 *   GEMINI_API_KEY_1 ... GEMINI_API_KEY_5
 *   GEMINI_API_KEYS=key1,key2,key3,key4,key5
 * Placeholders ("your_gemini_api_key_here") and empty values are ignored.
 */
const loadApiKeys = () => {
    const isRealKey = (k) => typeof k === 'string' && k.trim().length > 0 && !k.includes('your_');

    const keys = [];
    for (let i = 1; i <= 5; i++) {
        const key = process.env[`GEMINI_API_KEY_${i}`];
        if (isRealKey(key) && !keys.includes(key.trim())) keys.push(key.trim());
    }

    if (process.env.GEMINI_API_KEYS) {
        process.env.GEMINI_API_KEYS
            .split(',')
            .map(k => k.trim())
            .filter(isRealKey)
            .forEach(k => { if (!keys.includes(k)) keys.push(k); });
    }

    return keys.slice(0, 5);
};

// Remembers which key worked last so we keep using it until it fails
let preferredKeyIndex = 0;

/**
 * Run a Gemini prompt, automatically retrying with the next API key
 * if the current one fails (invalid key, quota/rate limit, network error, ...).
 * Returns null when no API key is configured.
 */
const generateWithFallback = async ({ systemPrompt, userPrompt, maxTokens, temperature }) => {
    const apiKeys = loadApiKeys();
    if (apiKeys.length === 0) return null;

    let lastError;
    const startIndex = preferredKeyIndex;

    for (let attempt = 0; attempt < apiKeys.length; attempt++) {
        const index = (startIndex + attempt) % apiKeys.length;
        const apiKey = apiKeys[index];

        try {
            const genAI = new GoogleGenerativeAI(apiKey);
            const model = genAI.getGenerativeModel({
                model: MODEL,
                systemInstruction: systemPrompt,
                generationConfig: {
                    maxOutputTokens: maxTokens,
                    temperature: temperature ?? 0.7
                }
            });

            const result = await model.generateContent(userPrompt);
            preferredKeyIndex = index; // stick with the key that worked
            return result.response.text();
        } catch (error) {
            lastError = error;
            console.warn(`Gemini key #${index + 1} failed (${error.message}). Trying next key...`);
        }
    }

    preferredKeyIndex = (startIndex + 1) % apiKeys.length; // rotate starting key for next call
    throw lastError;
};

const NO_KEY_MESSAGE = 'Please add at least one Gemini API key (GEMINI_API_KEY_1 ... GEMINI_API_KEY_5) to backend/.env to activate the AI assistant.';

/**
 * Generate a one-shot energy saving insight
 */
const generateEnergyInsights = async (currentPower, equipment) => {
    try {
        const activeEquipment = equipment
            .filter(eq => eq.status)
            .map(eq => `${eq.name} (${eq.power} kW)`)
            .join(', ');

        const text = await generateWithFallback({
            systemPrompt: 'You are an intelligent smart campus energy manager for a platform called EnergiSync. Give short, professional, data-specific 2-sentence energy saving insights.',
            userPrompt: `The campus is currently consuming ${currentPower} kW. Active equipment: ${activeEquipment || 'None'}. Provide a specific insight based on this data.`,
            maxTokens: 150
        });

        if (text === null) return NO_KEY_MESSAGE;
        return text || "Unable to generate insight.";
    } catch (error) {
        console.error("Gemini AI Insight Error:", error.message);
        return "I'm having trouble connecting to the AI brain right now. Please try again later.";
    }
};

/**
 * Chat with AI, with optional function-calling to control equipment
 */
const chatWithAi = async (message, currentPower, equipment) => {
    try {
        const equipmentListStr = equipment
            .map(e => `- ${e.name} in the ${e.zone} (Currently ${e.status ? 'ON' : 'OFF'})`)
            .join('\n') || 'None';

        const systemPrompt = `You are EnergiSync AI, a smart campus energy assistant.
Current live power draw: ${currentPower} kW.
Equipment:
${equipmentListStr}

If the user asks to control an equipment (including setting temperature, speed, or intensity), respond ONLY with a JSON object in this exact format:
{"action": "controlEquipment", "actions": [{"equipmentName": "AC", "command": "ON", "newValue": 20, "delay": 5}]}

- "command" can be "ON", "OFF", or "SET".
- "newValue" is the numerical value for temperature, speed (1-5), or intensity (0-100).
- "delay" is optional and should be in seconds.
- For all other questions, answer helpfully and concisely in plain text.`;

        const rawText = await generateWithFallback({
            systemPrompt,
            userPrompt: message,
            maxTokens: 300,
            temperature: 0.7
        });

        if (rawText === null) return { text: NO_KEY_MESSAGE };

        // Strip markdown code fences if the model wraps its JSON
        const cleanedText = rawText.replace(/```(?:json)?\s*/gi, '').replace(/```/g, '').trim();

        // Try to parse as an action JSON response
        const jsonMatch = cleanedText.match(/\{[\s\S]*"action"\s*:\s*"controlEquipment"[\s\S]*\}/);
        if (jsonMatch) {
            try {
                const actionData = JSON.parse(jsonMatch[0]);
                const hasDelay = actionData.actions.some(a => a.delay > 0);

                return {
                    text: hasDelay
                        ? "I've scheduled those commands with the requested delay."
                        : "I'll execute that command for you now.",
                    action: {
                        name: 'controlEquipment',
                        args: { actions: actionData.actions }
                    }
                };
            } catch (error) {
                console.warn("AI returned action-like text but JSON parsing failed:", error.message);
            }
        }

        return { text: rawText };

    } catch (error) {
        console.error("Gemini AI Chat Error:", error.message);
        return { text: "An error occurred while thinking. Please check your API keys and connection." };
    }
};

/**
 * Generate specific optimization advice for the Tariff Optimizer
 */
const generateOptimizationAdvice = async (equipment) => {
    try {
        const equipmentSummary = equipment
            .map(e => `- ${e.name} (${e.power}W) in ${e.zone}. Status: ${e.status ? 'ON' : 'OFF'}`)
            .join('\n');

        const text = await generateWithFallback({
            systemPrompt: 'You are an Expert Smart Energy Consultant. Analyze the provided equipment list and give 3 precise, actionable bullet points to optimize energy costs using time-of-day tariffs (Peak: 9-12 and 18-21, Off-Peak: 22-05). Be specific about which appliances to shift.',
            userPrompt: `Here is the current equipment configuration:\n${equipmentSummary}\nProvide optimization advice.`,
            maxTokens: 400,
            temperature: 0.7
        });

        if (text === null) return 'Please add at least one Gemini API key to activate AI optimizations.';
        return text || "No advice available at the moment.";
    } catch (error) {
        console.error("Gemini AI Advice Error:", error.message);
        return "Unable to generate optimization strategies right now.";
    }
};

module.exports = { generateEnergyInsights, chatWithAi, generateOptimizationAdvice };
