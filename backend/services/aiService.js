const { GoogleGenerativeAI } = require('@google/generative-ai');
const T = require('../config/tariff');
const { declarations, executeTool, MUTATING } = require('./aiTools');

// Preferred model first (GEMINI_MODEL), then stable aliases. Retired models
// (404 "no longer available") are skipped automatically and remembered.
const MODEL_CANDIDATES = [...new Set([process.env.GEMINI_MODEL, 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-flash-latest'].filter(Boolean))];
const deadModels = new Set();
const REQUEST_OPTS = { timeout: Number(process.env.GEMINI_TIMEOUT_MS) || 10000 };
const AGENT_DEADLINE_MS = 20000;
const MAX_TOOL_ROUNDS = 6;
const isModelGone = (e) => /\b404\b|no longer available|is not found/i.test(e?.message || '');

/** Collect up to 5 Gemini keys: GEMINI_API_KEY_1..5 or GEMINI_API_KEYS=a,b,c. Placeholders ignored. */
const loadApiKeys = () => {
    const isRealKey = (k) => typeof k === 'string' && k.trim().length > 0 && !k.includes('your_');
    const keys = [];
    for (let i = 1; i <= 5; i++) {
        const key = process.env[`GEMINI_API_KEY_${i}`];
        if (isRealKey(key) && !keys.includes(key.trim())) keys.push(key.trim());
    }
    (process.env.GEMINI_API_KEYS || '').split(',').map((k) => k.trim()).filter(isRealKey)
        .forEach((k) => { if (!keys.includes(k)) keys.push(k); });
    return keys.slice(0, 5);
};

let preferredKeyIndex = 0;

// A model that is overloaded (503 / "high demand") or timing out is skipped for 2 minutes;
// that is a model-wide problem, so trying the same model with another API key does not help.
const busyUntil = new Map();
const isBusy = (e) => /\b503\b|high demand|overloaded|unavailable|aborted|timed? ?out/i.test(e?.message || '');

/** Run fn(modelName) across candidate models: retire 404s, cool down busy models, try the next. */
const withModel = async (fn) => {
    let lastError;
    const now = Date.now();
    const candidates = MODEL_CANDIDATES.filter((m) => !deadModels.has(m) && !((busyUntil.get(m) || 0) > now));
    for (const model of candidates.length ? candidates : MODEL_CANDIDATES.filter((m) => !deadModels.has(m)).slice(0, 1)) {
        try { return await fn(model); } catch (e) {
            lastError = e;
            if (isModelGone(e)) { deadModels.add(model); console.warn(`Gemini model ${model} retired (404)`); continue; }
            if (isBusy(e)) { busyUntil.set(model, Date.now() + 120000); console.warn(`Gemini model ${model} busy, trying next model`); continue; }
            throw e; // auth / quota errors: let the caller rotate keys
        }
    }
    const err = lastError || new Error('No Gemini model available');
    err.allModelsBusy = true;
    throw err;
};

/** One-shot text generation with key rotation. Returns null when no key configured. */
const generateWithFallback = async ({ systemPrompt, userPrompt, maxTokens, temperature }) => {
    const apiKeys = loadApiKeys();
    if (!apiKeys.length) return null;
    let lastError;
    const startIndex = preferredKeyIndex;
    for (let attempt = 0; attempt < Math.min(apiKeys.length, 3); attempt++) {
        const index = (startIndex + attempt) % apiKeys.length;
        try {
            const genAI = new GoogleGenerativeAI(apiKeys[index]);
            const text = await withModel(async (modelName) => {
                const model = genAI.getGenerativeModel({
                    model: modelName, systemInstruction: systemPrompt,
                    generationConfig: { maxOutputTokens: maxTokens, temperature: temperature ?? 0.7 },
                }, REQUEST_OPTS);
                return (await model.generateContent(userPrompt)).response.text();
            });
            preferredKeyIndex = index;
            return text;
        } catch (error) {
            lastError = error;
            console.warn(`Gemini key #${index + 1} failed (${error.message?.slice(0, 160)})`);
            if (error.allModelsBusy) break; // every model is overloaded — another key will not help
        }
    }
    preferredKeyIndex = (startIndex + 1) % apiKeys.length;
    throw lastError;
};

const rupee = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

const systemPrompt = () => {
    const now = new Date();
    const band = T.bandForDate(now);
    return `You are EnergiSync AI, the home energy manager inside the EnergiSync smart-meter app (India, prices in ₹).
Current local time: ${now.toLocaleString('en-IN')} — tariff band ${band.label} at ₹${band.rate}/kWh.
ToD tariff: Off-peak 22:00-06:00 ₹${T.BANDS.OFF_PEAK.rate}, Normal 06-09 & 12-18 ₹${T.BANDS.NORMAL.rate}, Peak 09-12 & 18-22 ₹${T.BANDS.PEAK.rate}.

The site is a university campus: Block A (Academic: classrooms + faculty rooms, 4 floors), Block B (Labs, server room, seminar hall), Block C (Library, admin, cafeteria, auditorium, EV chargers, water pump) and SQ (Staff Quarters). Rooms are coded like A-101 (block A, floor 1, room 01); floor 0 is Ground.
For groups of devices (a floor, a room, all lights, all ACs in a block) use control_group, not many control_device calls.

You can act. Use the tools to read live data and to control, schedule and optimise devices.
Rules:
- Never invent numbers: call get_energy_summary / get_device_usage / get_devices before quoting usage or cost.
- When the user asks to do something (turn on/off, set, schedule, optimise, automate) call the tools to actually do it, then confirm what changed.
- "Optimise", "reduce my bill", "save money": call get_recommendations then apply_recommendations, and report the ₹/month impact.
- Never switch off essential devices (fridge, router, security camera) unless the user names them explicitly.
- When a tool result contains keptOnEssential, list those devices and say they were kept on deliberately (safety); offer "turn off everything including essential".
- When a tool result contains loadManagement, ALWAYS tell the user which devices autopilot deferred/turned down/switched off and the resulting kW.
- Load management: if the user turns many devices on, mention the load vs limit (get_load_status). "Reduce load", "too much load", "balance" → balance_load. "Limit load to X kW" → set_load_limit.
- Keep answers short (max ~6 lines), use ₹ and kWh, bullet points for lists. No markdown headings.`;
};

/** Convert UI chat history into Gemini history (must start with a user turn). */
const toGeminiHistory = (history = []) => {
    const out = history
        .filter((m) => m && typeof m.text === 'string' && m.text.trim() && !m.system)
        .slice(-12)
        .map((m) => ({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: m.text.slice(0, 2000) }] }));
    while (out.length && out[0].role !== 'user') out.shift();
    return out;
};

/** Stable key for memoising tool calls (arg order / case insensitive). */
const memoKey = (name, args = {}) => `${name}:${JSON.stringify(Object.keys(args || {}).sort().reduce((o, k) => {
    const v = args[k];
    if (v !== undefined && v !== null) o[k] = typeof v === 'string' ? v.toLowerCase().trim() : v;
    return o;
}, {}))}`;

const summariseActions = (actions) => actions.map((a) => {
    const r = a.result || {};
    if (a.tool === 'control_device') return r.ok ? `✅ ${r.device?.name || r.device}: ${r.scheduled || r.device?.status}${r.device?.value != null && r.device?.unit ? ` @ ${r.device.value}${r.device.unit}` : ''}` : `⚠️ ${r.error}`;
    if (a.tool === 'schedule_device') return r.ok ? `🗓️ ${r.device}: ${r.schedule ? `${r.schedule.time ? `ON ${r.schedule.time}` : ''}${r.schedule.offTime ? ` OFF ${r.schedule.offTime}` : ''}${r.schedule.repeat ? ' daily' : ''}` : 'schedule cleared'}` : `⚠️ ${r.error}`;
    if (a.tool === 'apply_recommendations') return `⚡ Applied: ${(r.applied || []).join('; ') || 'nothing new to apply'}`;
    if (a.tool === 'balance_load') return r.actions?.length ? `⚖️ Load ${r.before}→${r.after} kW (limit ${r.limitKw} kW): ${r.actions.map((x) => `${x.device} ${x.action}`).join('; ')}` : `⚖️ Load ${r.after ?? ''} kW is within the limit`;
    if (a.tool === 'set_load_limit') return r.ok ? `⚖️ Load limit set to ${r.maxLoadKw} kW${r.immediateActions?.length ? ` — ${r.immediateActions.map((x) => `${x.device} ${x.action}`).join('; ')}` : ''}` : `⚠️ ${r.error}`;
    if (a.tool === 'control_group') return r.ok ? `🏫 ${r.changed} of ${r.matched} devices ${a.args?.action}${r.skippedEssential ? ` (${r.skippedEssential} essential kept on)` : ''} · ${r.totalKw} kW now` : `⚠️ ${r.error}`;
    if (a.tool === 'control_all') return `🔌 All devices ${r.action}: ${r.changedCount ?? r.changed?.length ?? 0} changed (${r.totalKw} kW now)${r.keptOnEssential?.length ? `\n🛡 Kept running (essential): ${r.keptOnEssential.join(', ')}` : ''}${r.loadManagement ? `\n⚖️ Autopilot kept load under ${r.loadManagement.limitKw} kW: ${r.loadManagement.actions.map((x) => `${x.device} ${x.action}`).join('; ')}` : ''}`;
    if (a.tool === 'set_autopilot') return `🤖 Autopilot ${r.autopilot ? `enabled (load ${r.loadKw}/${r.limitKw} kW)` : 'disabled'}${r.immediateActions?.length ? ` — ${r.immediateActions.join(', ')}${r.moreActions ? ` +${r.moreActions} more` : ''}` : ''}`;
    return '';
}).filter(Boolean).join('\n');

/**
 * Agentic chat: Gemini decides which tools to call; tools run server-side.
 * Tool results are memoised per request so a key-rotation retry never
 * executes the same device action twice.
 */
const runGeminiAgent = async (message, history) => {
    const apiKeys = loadApiKeys();
    if (!apiKeys.length) return null;

    const memo = new Map();
    const actions = [];
    const runTool = async (name, args) => {
        const key = memoKey(name, args);
        if (!memo.has(key)) {
            const result = await executeTool(name, args || {});
            memo.set(key, result);
            if (MUTATING.has(name)) actions.push({ tool: name, args, result });
        }
        return memo.get(key);
    };

    let lastError;
    const startIndex = preferredKeyIndex;
    const startedAt = Date.now();
    for (let attempt = 0; attempt < apiKeys.length; attempt++) {
        if (Date.now() - startedAt > AGENT_DEADLINE_MS) break;
        const index = (startIndex + attempt) % apiKeys.length;
        try {
            const genAI = new GoogleGenerativeAI(apiKeys[index]);
            let chat;
            let result = await withModel(async (modelName) => {
                const model = genAI.getGenerativeModel({
                    model: modelName, systemInstruction: systemPrompt(),
                    tools: [{ functionDeclarations: declarations }],
                    generationConfig: { temperature: 0.3, maxOutputTokens: 1024 },
                }, REQUEST_OPTS);
                chat = model.startChat({ history: toGeminiHistory(history) });
                return chat.sendMessage(message);
            });
            for (let i = 0; i < MAX_TOOL_ROUNDS; i++) {
                const calls = result.response.functionCalls() || [];
                if (!calls.length) break;
                const responses = [];
                for (const call of calls) {
                    const output = await runTool(call.name, call.args);
                    responses.push({ functionResponse: { name: call.name, response: { result: output } } });
                }
                result = await chat.sendMessage(responses);
            }
            preferredKeyIndex = index;
            let text = '';
            try { text = result.response.text(); } catch { text = ''; }
            return { text: text.trim() || summariseActions(actions) || 'Done.', actions, engine: 'gemini' };
        } catch (error) {
            lastError = error;
            console.warn(`Gemini key #${index + 1} failed (${error.message?.slice(0, 160)})`);
            if (actions.length) break; // don't replay a half-finished agent run on another key
            if (error.allModelsBusy) break; // every model is overloaded — fall back to the rule engine now
        }
    }
    preferredKeyIndex = (startIndex + 1) % apiKeys.length;
    const err = lastError || new Error('Gemini unavailable');
    err.partialActions = actions;
    err.memo = memo;
    throw err;
};

// ───────────────────────── Rule-based fallback agent ─────────────────────────
// Lets the assistant control and optimise devices even with no / exhausted API keys.

const parseTime = (text) => {
    const m = /\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\bat\s+(\d{1,2})(?::(\d{2}))?\b/i.exec(text);
    if (!m) return null;
    let h = Number(m[1] ?? m[4]); const min = Number(m[2] ?? m[5] ?? 0); const ap = (m[3] || '').toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    if (h > 23 || min > 59) return null;
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
};

const extractDeviceName = async (text) => {
    const Equipment = require('../models/Equipment');
    const { normalize } = require('./deviceService');
    const list = await Equipment.find();
    const q = text.toLowerCase();
    const full = list.filter((e) => normalize(q).includes(normalize(e.name))).sort((a, b) => b.name.length - a.name.length)[0];
    if (full) return full.name;
    const aliases = { ac: 'Cooling', 'air conditioner': 'Cooling', geyser: 'Water Heater', heater: 'Water Heater', ev: 'EV Charger', car: 'EV Charger', washer: 'Washing Machine', 'washing machine': 'Washing Machine', lights: 'Lights', light: 'Lights', tv: 'TV', fan: 'Fan', fridge: 'Fridge', router: 'Router', wifi: 'Router', camera: 'Camera', speaker: 'Speaker', lift: 'Elevator' };
    for (const [alias, target] of Object.entries(aliases)) {
        if (new RegExp(`\\b${alias}\\b`).test(q)) {
            const hit = target === 'Cooling'
                ? list.find((e) => e.type === 'Cooling' && (e.maxScale || 0) > 15)
                : list.find((e) => e.name.toLowerCase().includes(target.toLowerCase()));
            if (hit) return hit.name;
        }
    }
    const words = q.split(/\W+/).filter((w) => w.length > 3);
    const hit = list.find((e) => words.some((w) => e.name.toLowerCase().includes(w)));
    return hit ? hit.name : null;
};

const fallbackAgent = async (message, memo = new Map()) => {
    const q = message.toLowerCase();
    const actions = [];
    const run = async (name, args) => {
        const key = memoKey(name, args);
        const result = memo.has(key) ? memo.get(key) : await executeTool(name, args);
        memo.set(key, result);
        if (MUTATING.has(name)) actions.push({ tool: name, args, result });
        return result;
    };

    const limitMatch = /(?:limit|cap|max(?:imum)?)\D{0,25}?(\d+(?:\.\d+)?)\s*k ?w/.exec(q);
    if (limitMatch) {
        const r = await run('set_load_limit', { max_kw: Number(limitMatch[1]) });
        if (!r.ok) return { text: `⚠️ ${r.error}`, actions };
        return { text: `⚖️ Load limit set to ${r.maxLoadKw} kW.${r.autopilot ? (r.immediateActions.length ? `\nAutopilot acted now:\n${r.immediateActions.map((x) => `• ${x.device}: ${x.action}`).join('\n')}` : ' Current load is within it.') : '\nTurn on autopilot so I enforce it automatically.'}`, actions };
    }
    if (/(reduce|balance|shed|lower|cut|too (much|high)).{0,15}load|overload|load (is )?(too )?high/.test(q)) {
        const r = await run('balance_load', {});
        return { text: r.actions.length ? `⚖️ Load brought from ${r.before} kW to ${r.after} kW (limit ${r.limitKw} kW):\n${r.actions.map((x) => `• ${x.device}: ${x.action}`).join('\n')}` : `✅ Load is ${r.after} kW — already within the ${r.limitKw} kW limit.`, actions };
    }
    if (/\bload\b|how much power|current (power|draw)|kw now/.test(q) && !/\bschedul/.test(q)) {
        const r = await run('get_load_status', {});
        return { text: `${r.overloaded ? '⚠️' : '✅'} Live load ${r.kw} kW of ${r.limitKw} kW limit (${r.utilisationPct}%).\nHeaviest: ${r.heaviest.map((h) => `${h.name} ${h.watts} W`).join(', ') || 'none'}.${r.overloaded && !r.autopilot ? '\nSay "reduce load" or enable autopilot.' : ''}`, actions };
    }
    const scope = {};
    const bm = /\bblock\s*([abc])\b|\b(staff quarters)\b/.exec(q);
    if (bm) scope.block = bm[1] ? bm[1].toUpperCase() : 'SQ';
    const fm = /\b(ground)\s*floor|\bfloor\s*(\d)|\b(\d)(?:st|nd|rd|th)\s*floor/.exec(q);
    if (fm) scope.floor = fm[1] ? 0 : Number(fm[2] ?? fm[3]);
    const rm = /\b(?:room\s*)?([abc])-?(\d{3})\b/i.exec(q);
    if (rm && /room|[abc]-\d{3}/i.test(q)) scope.room = `${rm[1].toUpperCase()}-${rm[2]}`;
    const cats = { hvac: /\bac'?s?\b|air ?con|cooling/, lighting: /lights?\b|lighting/, fans: /\bfans?\b/, it: /\bpcs?\b|computers?|workstations?/, av: /projectors?|sound|smart ?boards?/ };
    for (const [c, re] of Object.entries(cats)) if (re.test(q)) { scope.category = c; break; }
    if (/classrooms?/.test(q)) scope.roomType = 'classroom';
    if (/\blabs?\b/.test(q) && !scope.room) scope.roomType = scope.roomType || 'computerLab';
    const groupAct = /\boff\b|shut|stop/.test(q) ? 'OFF' : /\bon\b|start/.test(q) ? 'ON' : /set|to \d/.test(q) ? 'SET' : null;
    if (groupAct && (scope.block || scope.floor !== undefined || scope.room || ((scope.category || scope.roomType) && /\ball\b|every/.test(q)))) {
        const val = /(\d{1,3})\s*(°|degrees?|%|percent|level)/.exec(q);
        const r = await run('control_group', { action: val && groupAct === 'SET' ? 'SET' : groupAct, ...(val ? { value: Number(val[1]) } : {}), ...scope, ...(/includ\w* essential|force/.test(q) ? { include_essential: true } : {}) });
        if (!r.ok) return { text: `⚠️ ${r.error}`, actions };
        const where = [scope.room && `room ${scope.room}`, scope.block && `Block ${scope.block}`, scope.floor !== undefined && (scope.floor === 0 ? 'ground floor' : `floor ${scope.floor}`)].filter(Boolean).join(', ');
        return { text: `🏫 ${r.changed} of ${r.matched} ${scope.category || 'devices'}${where ? ` in ${where}` : ''} ${groupAct === 'SET' || (val && groupAct === 'SET') ? `set to ${val ? val[1] : ''}` : `turned ${groupAct}`}${r.skippedEssential ? ` (${r.skippedEssential} essential kept running)` : ''}. Campus load now ${r.totalKw} kW.${r.loadManagement ? `\n⚖️ Autopilot: ${r.loadManagement.actions.map((x) => `${x.device} ${x.action}`).join('; ')}` : ''}`, actions };
    }
    if (/campus|blocks?\b|overview/.test(q) && !groupAct) {
        const o = await run('get_campus_overview', {});
        return { text: `🏫 Campus: ${o.totals.on}/${o.totals.devices} devices on, ${o.totals.liveKw} kW live, ${o.totals.kwhToday} kWh today.\n${o.blocks.map((b) => `• Block ${b.block} (${b.name}): ${b.on} on · ${b.liveKw} kW${b.afterHoursOn ? ` · ⚠️ ${b.afterHoursOn} after-hours` : ''}`).join('\n')}`, actions };
    }
    const includeEssential = /includ\w* essential|essential too|force|even essential|everything including/.test(q);
    const wantsOff = /\boff\b|shut ?down|switch(ed)? off|power off|stop/.test(q);
    const wantsOn = !wantsOff && /\bon\b|start|power up/.test(q);
    const allScope = /\b(all|every(thing)?|whole|entire)\b/.test(q);
    if (allScope && wantsOff && !scope.block && scope.floor === undefined && !scope.room && !scope.category && !scope.roomType) {
        const r = await run('control_all', { action: 'OFF', include_essential: includeEssential });
        const kept = r.keptOnEssential || [];
        return {
            text: `${r.changedCount ? `✅ Switched off ${r.changedCount} device(s) across the campus.` : '✅ Everything that can be switched off is already off.'} Load now ${r.totalKw} kW.${kept.length ? `\n🛡 Kept running on purpose (essential/safety): ${kept.join(', ')}.\nSay "turn off everything including essential" to switch these off too.` : ''}`,
            actions,
        };
    }
    if (allScope && wantsOn && !scope.block && scope.floor === undefined && !scope.room && !scope.category && !scope.roomType) {
        const r = await run('control_all', { action: 'ON' });
        const status = await run('get_load_status', {});
        const shed = r.loadManagement ? `\n⚖️ That was ${r.requestedKw} kW — over your ${r.loadManagement.limitKw} kW limit, so autopilot:\n${r.loadManagement.actions.map((x) => `• ${x.device}: ${x.action}`).join('\n')}` : '';
        return { text: `🔌 Turned on ${r.changedCount} device(s) — load now ${r.totalKw} kW.${shed}${!shed && r.totalKw > status.limitKw ? `\n⚠️ Over your ${status.limitKw} kW limit — say "reduce load" or enable autopilot.` : ''}`, actions };
    }
    if (/auto ?pilot|auto[- ]?optimi[sz]|automat/.test(q)) {
        const enabled = !/\b(off|disable|stop|deactivate)\b/.test(q);
        const r = await run('set_autopilot', { enabled });
        return { text: `🤖 Autopilot ${r.autopilot ? `enabled. Load ${r.loadKw} kW of ${r.limitKw} kW limit (${r.tariff} tariff).\nI check every 30 s: defer flexible loads, turn down ACs/lights/fans, then switch off non-essentials — essential devices are never touched.` : 'disabled — devices stay as they are; I will not change anything automatically.'}${r.immediateActions?.length ? `\nDone now:\n${r.immediateActions.map((x) => `• ${x}`).join('\n')}${r.moreActions ? `\n• …and ${r.moreActions} more` : ''}` : ''}`, actions };
    }
    if (/optimi[sz]|save (money|energy|cost)|reduce (my )?(bill|cost)|cut (my )?(bill|cost)|lower (my )?bill/.test(q) && !/^(how|what|why|which)/.test(q.trim())) {
        const recs = await run('get_recommendations', {});
        const pending = recs.recommendations.filter((r) => !r.applied);
        if (!pending.length) return { text: '✅ Everything is already optimised. Turn on autopilot to keep it that way.', actions };
        const res = await run('apply_recommendations', { all: true });
        const total = pending.reduce((s, r) => s + r.monthlySavings, 0);
        return { text: `⚡ Applied ${res.applied.length} optimisation(s), worth about ${rupee(total)}/month:\n${res.applied.map((t) => `• ${t}`).join('\n')}`, actions };
    }
    if (/recommend|suggest|tips?\b|advice|how (can|do) i (save|reduce)/.test(q)) {
        const r = await run('get_recommendations', {});
        if (!r.recommendations.length) return { text: 'No savings opportunities right now — your usage is already tariff-friendly.', actions };
        return { text: `Top savings (≈${rupee(r.totalMonthlySavings)}/month):\n${r.recommendations.slice(0, 5).map((x) => `• ${x.title} — ${rupee(x.monthlySavings)}/mo${x.applied ? ' ✓' : ''}`).join('\n')}\nSay "optimise" and I'll apply them.`, actions };
    }


    const device = await extractDeviceName(q);
    const delay = /in (\d+) ?min/.exec(q);

    if (device && /schedul|tonight|tomorrow|daily|every ?day|\bat \d/.test(q) && parseTime(q)) {
        const on = parseTime(q);
        const r = await run('schedule_device', { device_name: device, on_time: on, repeat: /daily|every ?day/.test(q) });
        return { text: r.ok ? `🗓️ ${r.device} scheduled to start at ${on}${r.schedule.repeat ? ' daily' : ''}${r.tariffAtStart ? ` (${r.tariffAtStart})` : ''}.` : `⚠️ ${r.error}`, actions };
    }
    const valueMatch = /(?:to|at|set)\s*(\d{1,3})\s*(°|degrees?|c\b|%|percent|level)?/.exec(q);
    if (device && valueMatch && /set|to \d|increase|decrease|raise|lower|temperature|temp|level|brightness|%|°|degree/.test(q)) {
        const r = await run('control_device', { device_name: device, action: 'SET', value: Number(valueMatch[1]), delay_minutes: delay ? Number(delay[1]) : undefined });
        return { text: r.ok ? (r.scheduled ? `⏱️ ${r.device}: ${r.scheduled}` : `✅ ${r.device.name} set to ${r.device.value}${r.device.unit} (${r.device.status}).`) : `⚠️ ${r.error}`, actions };
    }
    if (device && /\b(on|off|start|stop|shut|switch|turn)\b/.test(q)) {
        const off = /\boff\b|\bstop\b|\bshut\b/.test(q);
        const r = await run('control_device', { device_name: device, action: off ? 'OFF' : 'ON', delay_minutes: delay ? Number(delay[1]) : undefined });
        return { text: r.ok ? (r.scheduled ? `⏱️ ${r.device}: ${r.scheduled}` : `✅ ${r.device.name} is now ${r.device.status}.`) : `⚠️ ${r.error}`, actions };
    }
    if (/tariff|peak|rate|cheap|when should/.test(q)) {
        const t = await run('get_tariff', {});
        return { text: `Now: ${t.current.label} at ₹${t.current.rate}/kWh.\n${t.windows.map((w) => `• ${w.start}-${w.end} ${w.label} ₹${w.rate}`).join('\n')}\nRun heavy loads after 22:00.`, actions };
    }
    if (/which device|most|top|breakdown|by device|appliance/.test(q)) {
        const r = await run('get_device_usage', { range: '30d' });
        return { text: `Last 30 days by device:\n${r.devices.filter((x) => x.kwh > 0).slice(0, 5).map((x) => `• ${x.name}: ${x.kwh} kWh, ${rupee(x.cost)} (${x.sharePct}%)`).join('\n')}`, actions };
    }
    if (/status|what.*(on|running)|devices|list/.test(q)) {
        const d = await run('get_devices', {});
        const on = d.devices.filter((x) => x.status === 'ON');
        return { text: `${on.length} of ${d.devices.length} devices on, drawing ${(d.totalCurrentWatts / 1000).toFixed(2)} kW:\n${on.map((x) => `• ${x.name} (${x.currentWatts} W)`).join('\n') || '• none'}`, actions };
    }
    const range = /today/.test(q) ? 'today' : /week|7 ?d/.test(q) ? '7d' : 'mtd';
    const s = await run('get_energy_summary', { range });
    return {
        text: `${range === 'today' ? 'Today' : range === '7d' ? 'Last 7 days' : 'This month so far'}: ${s.totalKwh} kWh, ${rupee(s.totalCost)}, ${s.co2Kg} kg CO₂. Peak-hour share ${s.peakSharePct}%.\nProjected bill: ${rupee(s.month.projectedBill)}. Live draw ${s.livePowerKw} kW.\nTry: "optimise my bill", "turn off the AC", "schedule EV charger at 11 pm", "enable autopilot".`,
        actions,
    };
};

const chatWithAi = async (message, history = []) => {
    try {
        const result = await runGeminiAgent(message, history);
        if (result) return result;
    } catch (error) {
        console.error('Gemini agent failed, using rule engine:', error.message?.slice(0, 200));
        if (error.partialActions?.length) {
            return { text: summariseActions(error.partialActions), actions: error.partialActions, engine: 'gemini-partial' };
        }
        return { ...(await fallbackAgent(message, error.memo)), engine: 'rules' };
    }
    return { ...(await fallbackAgent(message)), engine: 'rules' };
};

/** Short data-driven insight for the dashboard. */
const generateEnergyInsights = async () => {
    const analytics = require('./analyticsService');
    const optimizer = require('./optimizer');
    const [s, recs] = await Promise.all([analytics.summary('30d'), optimizer.getRecommendations()]);
    const top = recs.find((r) => !r.applied);
    const facts = `Last 30 days: ${s.totalKwh} kWh, ${rupee(s.totalCost)}, peak share ${s.peakSharePct}%, efficiency ${s.efficiencyScore}/100. Live draw ${s.live.kw} kW, current band ${s.currentTariff.label}. Top open opportunity: ${top ? `${top.title} (${rupee(top.monthlySavings)}/month)` : 'none'}.`;
    const fallback = top
        ? `${s.peakSharePct}% of your energy is used at peak rates. ${top.title} to save about ${rupee(top.monthlySavings)} a month.`
        : `Only ${s.peakSharePct}% of your energy now runs at peak rates. Keep heavy loads after 22:00 to stay efficient.`;
    try {
        const text = await generateWithFallback({
            systemPrompt: 'You are an energy manager. Write ONE or TWO short, specific sentences of advice using only the numbers given. Use ₹. No markdown.',
            userPrompt: facts, maxTokens: 120, temperature: 0.4,
        });
        return text?.trim() || fallback;
    } catch {
        return fallback;
    }
};

/** Tariff optimiser narrative, grounded in computed recommendations. */
const generateOptimizationAdvice = async () => {
    const optimizer = require('./optimizer');
    const analytics = require('./analyticsService');
    const [recs, s] = await Promise.all([optimizer.getRecommendations(), analytics.summary('30d')]);
    const lines = recs.slice(0, 5).map((r) => `- ${r.title}${r.applied ? ' (already applied)' : ''}: ${r.description} Saves ${rupee(r.monthlySavings)}/month.`);
    const fallback = recs.length
        ? `• ${recs.slice(0, 3).map((r) => `${r.title} — saves ~${rupee(r.monthlySavings)}/month`).join('\n• ')}\n• Turn on Autopilot to enforce these automatically during peak hours.`
        : '• Your appliances already avoid peak hours.\n• Keep EV charging and laundry after 22:00.\n• Keep the AC at 24°C or above.';
    try {
        const text = await generateWithFallback({
            systemPrompt: `You are an expert energy consultant. Give exactly 3 concise bullet points (start each with •) on reducing cost with the ToD tariff (Peak 09-12 & 18-22 ₹${T.BANDS.PEAK.rate}, Off-peak 22-06 ₹${T.BANDS.OFF_PEAK.rate}). Use only the data provided; quote ₹ figures. No markdown bold.`,
            userPrompt: `30-day usage: ${s.totalKwh} kWh, ${rupee(s.totalCost)}, ${s.peakSharePct}% in peak.\nComputed opportunities:\n${lines.join('\n') || 'none'}`,
            maxTokens: 400, temperature: 0.5,
        });
        return text?.trim() || fallback;
    } catch {
        return fallback;
    }
};

module.exports = { generateEnergyInsights, chatWithAi, generateOptimizationAdvice, fallbackAgent, loadApiKeys };
