const { generateEnergyInsights, chatWithAi, generateOptimizationAdvice } = require('../services/aiService');
const { HttpError } = require('../middleware/http');

// POST /api/ai/chat  { message, history?: [{ role, text }] }
const chat = async (req, res) => {
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (!message) throw new HttpError(400, 'message is required');
    if (message.length > 1000) throw new HttpError(400, 'message too long');
    const history = Array.isArray(req.body.history) ? req.body.history : [];
    res.json(await chatWithAi(message, history));
};

// GET /api/ai/insight
const insight = async (req, res) => res.json({ text: await generateEnergyInsights() });

// POST /api/ai/advice
const advice = async (req, res) => res.json({ text: await generateOptimizationAdvice() });

module.exports = { chat, insight, advice };
