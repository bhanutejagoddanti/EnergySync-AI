const optimizer = require('../services/optimizer');
const AppSettings = require('../models/AppSettings');
const { HttpError } = require('../middleware/http');

const recommendations = async (req, res) => res.json(await optimizer.getRecommendations());

const apply = async (req, res) => res.json(await optimizer.applyRecommendation(req.params.id, 'optimizer'));

const applyAll = async (req, res) => res.json(await optimizer.applyAll('optimizer', req.body?.minPriority || 'low'));

const getSettings = async (req, res) => res.json(await AppSettings.get());

const updateSettings = async (req, res) => {
    const allowed = {};
    const b = req.body || {};
    if (b.autoOptimize !== undefined) allowed.autoOptimize = Boolean(b.autoOptimize);
    if (b.comfortMinAcTemp !== undefined) {
        const v = Number(b.comfortMinAcTemp);
        if (!(v >= 16 && v <= 30)) throw new HttpError(400, 'comfortMinAcTemp must be 16-30');
        allowed.comfortMinAcTemp = v;
    }
    if (b.maxLoadKw !== undefined) {
        const v = Number(b.maxLoadKw);
        if (!(v >= 0 && v <= 1000)) throw new HttpError(400, 'maxLoadKw must be 0-1000 (0 disables the limit)');
        const floor = await optimizer.essentialRatedKw();
        if (v > 0 && v < floor) throw new HttpError(400, `Limit must be at least ${Math.ceil(floor)} kW — the essential load (server room, lifts, fridges) can never be switched off`);
        allowed.maxLoadKw = v;
    }
    if (b.monthlyBudget !== undefined) allowed.monthlyBudget = Math.max(0, Number(b.monthlyBudget) || 0);
    if (b.carbonTargetKg !== undefined) allowed.carbonTargetKg = Math.max(0, Number(b.carbonTargetKg) || 0);
    const s = await AppSettings.findOneAndUpdate({ key: 'global' }, { $set: allowed }, { upsert: true, returnDocument: 'after' });
    const actions = s.autoOptimize && (allowed.autoOptimize || allowed.maxLoadKw !== undefined) ? await optimizer.runAutopilot() : [];
    res.json({ ...s.toObject(), immediateActions: actions });
};

const load = async (req, res) => res.json(await optimizer.getLoadStatus());

// POST /api/optimizer/balance — shed load now, even if autopilot is off
const balance = async (req, res) => res.json(await optimizer.enforceLoadLimit({ force: true }));

// GET /api/optimizer/log?limit=50&since=ISO&sources=optimizer,scheduler
const log = async (req, res) => {
    const since = req.query.since ? new Date(req.query.since) : undefined;
    const sources = req.query.sources ? String(req.query.sources).split(',').map((x) => x.trim()).filter(Boolean) : undefined;
    res.json(await optimizer.getLog(Math.min(500, Number(req.query.limit) || 50), { since, sources }));
};

module.exports = { recommendations, apply, applyAll, getSettings, updateSettings, log, load, balance };
