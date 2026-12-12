import { useState, useContext, useEffect, useRef, useCallback, Fragment } from 'react';
import { EnergyContext } from '../context/EnergyContext';
import {
    Bot, X, Send, Sparkles, Mic, MicOff, Trash2, Maximize2, Minimize2, Zap, IndianRupee, Gauge,
    CalendarClock, Power, TrendingDown, Cpu, CheckCircle2, AlertTriangle, Scale, Copy, Check,
} from 'lucide-react';
import { api } from '../api';
import './AIAssistantWidget.css';

const STORAGE_KEY = 'energisync_chat_v2';
const LOG_KEY = 'energisync_chat_lastlog';
const LOG_POLL_MS = 6000;

const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
};

/** Group automation-log entries written together (one autopilot pass / one recommendation). */
const groupLogs = (logs) => {
    const groups = [];
    for (const e of logs) {
        const t = new Date(e.createdAt).getTime();
        const head = (e.detail || '').split(':')[0];
        const g = groups[groups.length - 1];
        if (g && g.source === e.source && t - g.lastTs < 5000 && (g.head === head || e.source === 'scheduler')) { g.entries.push(e); g.lastTs = t; }
        else groups.push({ source: e.source, head, ts: t, lastTs: t, entries: [e] });
    }
    return groups;
};

/** Turn a log group into a chat message. */
const automationMessage = (g) => {
    const first = g.entries[0];
    const detail = first.detail || '';
    let kind = 'autopilot'; let title = 'Autopilot'; let subtitle = '';
    if (g.source === 'scheduler') { kind = 'schedule'; title = 'Scheduler'; subtitle = 'Scheduled switching'; }
    else if (/^Load /.test(detail)) { kind = 'load'; title = 'Autopilot · load control'; subtitle = detail.split(':')[0]; }
    else if (/est\. ₹/.test(detail)) { kind = 'optimise'; title = 'Optimisation applied'; subtitle = detail.replace(/\s*\(est\..*$/, ''); }
    else if (/during peak|peak tariff/i.test(detail)) { kind = 'peak'; title = 'Autopilot · peak tariff'; subtitle = detail.replace(/^Autopilot /, ''); }
    const actionOf = (e) => {
        const d = e.detail || '';
        if (kind === 'load') return d.split(': ').slice(1).join(': ') || e.action;
        if (kind === 'schedule') return d.replace(/^Scheduled /, '') || e.action;
        if (e.action === 'SET') return d.match(/to (\d+[^ ]*)/)?.[0] || 'adjusted';
        const at = d.match(/to (\d\d:\d\d)/)?.[1] || (/off-peak/i.test(d) ? '22:00 (off-peak)' : null);
        return { ON: 'switched on', OFF: 'switched off', SCHEDULE: at ? `moved to ${at}` : 'scheduled' }[e.action] || e.action;
    };
    const items = g.entries.map((e) => ({ device: e.equipmentName, action: actionOf(e) }));
    const savings = g.entries.reduce((s2, e) => s2 + (e.estimatedSavings || 0), 0);
    const text = `${title}: ${items.length} device change(s)${subtitle ? ` — ${subtitle}` : ''}. ${items.slice(0, 6).map((i) => `${i.device} ${i.action}`).join('; ')}${items.length > 6 ? `; +${items.length - 6} more` : ''}`;
    return { role: 'assistant', automation: { kind, title, subtitle, items, savings }, text, ts: g.ts };
};

const AUTO_ICON = { load: Scale, peak: Gauge, optimise: TrendingDown, schedule: CalendarClock, autopilot: Cpu };

const AutomationCard = ({ a }) => {
    const [all, setAll] = useState(false);
    const Icon = AUTO_ICON[a.kind] || Cpu;
    const shown = all ? a.items : a.items.slice(0, 5);
    return (
        <div className={`ai-auto-card ${a.kind}`}>
            <div className="ai-auto-head">
                <span className="ai-auto-icon"><Icon size={16} /></span>
                <div><strong>{a.title}</strong>{a.subtitle && <span>{a.subtitle}</span>}</div>
            </div>
            <ul>
                {shown.map((it, i) => <li key={i}><b>{it.device}</b> <em>{it.action}</em></li>)}
            </ul>
            <div className="ai-auto-foot">
                <span>{a.items.length} device{a.items.length === 1 ? '' : 's'} changed{a.savings > 0 ? ` · est. saving ₹${a.savings.toFixed(a.savings < 10 ? 2 : 0)}` : ''}</span>
                {a.items.length > 5 && <button onClick={() => setAll((v) => !v)}>{all ? 'Show less' : `Show all ${a.items.length}`}</button>}
            </div>
        </div>
    );
};
const WELCOME = {
    role: 'assistant',
    text: "Hi! I'm **EnergiSync AI**. I can read your live usage and bills, control and schedule devices, keep your load under a limit and optimise your costs automatically.",
    ts: Date.now(),
};

const QUICK_ACTIONS = [
    { icon: IndianRupee, title: 'Bill so far', prompt: 'How much have I spent this month and what is my projected bill?', tone: 'green' },
    { icon: TrendingDown, title: 'Optimise bill', prompt: 'Optimise my bill', tone: 'blue' },
    { icon: Gauge, title: 'Live load', prompt: 'What is my current load?', tone: 'orange' },
    { icon: Scale, title: 'Reduce load', prompt: 'Reduce my load', tone: 'purple' },
    { icon: Power, title: 'Campus overview', prompt: 'Give me a campus overview by block', tone: 'yellow' },
    { icon: Cpu, title: 'Enable autopilot', prompt: 'Enable autopilot', tone: 'green' },
];

const FOLLOW_UPS = {
    control_all: ['What is my current load?', 'Turn everything off'],
    control_device: ['What is my current load?', 'Which device costs the most?'],
    apply_recommendations: ['Enable autopilot', 'What is my projected bill?'],
    set_autopilot: ['Limit my load to 5 kW', 'What is my current load?'],
    balance_load: ['Enable autopilot', 'Which device costs the most?'],
    set_load_limit: ['Turn on all devices', 'What is my current load?'],
    schedule_device: ['Show my device status', 'Optimise my bill'],
    control_group: ['Campus overview', 'What is my current load?'],
    get_campus_overview: ['Turn off all lights in Block A', 'Which block uses the most energy?'],
    default: ['Campus overview', 'Optimise my bill', 'Reduce my load'],
};

const loadSaved = () => {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return Array.isArray(parsed) && parsed.length ? parsed : [WELCOME];
    } catch { return [WELCOME]; }
};

const timeLabel = (ts) => new Date(ts).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

/** Minimal, safe markdown: **bold**, bullet lists, line breaks. */
const RichText = ({ text }) => {
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    const blocks = [];
    let list = [];
    const flush = () => { if (list.length) { blocks.push({ type: 'ul', items: list }); list = []; } };
    lines.forEach((line) => {
        const m = /^\s*(?:[*•-]|\d+\.)\s+(.*)$/.exec(line);
        if (m) list.push(m[1]);
        else { flush(); if (line.trim()) blocks.push({ type: 'p', text: line }); }
    });
    flush();
    const inline = (t) => t.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
        part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>);
    return blocks.map((b, i) => (b.type === 'ul'
        ? <ul key={i}>{b.items.map((it, j) => <li key={j}>{inline(it)}</li>)}</ul>
        : <p key={i}>{inline(b.text)}</p>));
};

/** Turn a server action into a visual card. */
const ActionCard = ({ action }) => {
    const [showAll, setShowAll] = useState(false);
    const r = action.result || {};
    const failed = r.ok === false || r.error;
    let icon = Zap; let title = action.tool; let lines = [];
    switch (action.tool) {
        case 'control_device':
            icon = Power;
            title = r.device?.name || r.device || 'Device';
            lines = [r.scheduled ? `⏱ ${r.scheduled}` : `${r.device?.status}${r.device?.unit ? ` · ${r.device.value}${r.device.unit === 'Level' ? ' lvl' : r.device.unit}` : ''} · ${r.device?.currentWatts ?? 0} W`];
            break;
        case 'control_all':
            icon = Power; title = `All devices ${r.action}`;
            lines = [`${r.changed?.length || 0} changed · now ${r.totalKw} kW`];
            break;
        case 'schedule_device':
            icon = CalendarClock; title = r.device || 'Schedule';
            lines = [r.schedule ? `${r.schedule.time ? `On ${r.schedule.time}` : ''}${r.schedule.offTime ? ` · Off ${r.schedule.offTime}` : ''}${r.schedule.repeat ? ' · daily' : ''}${r.tariffAtStart ? ` · ${r.tariffAtStart}` : ''}` : 'Schedule cleared'];
            break;
        case 'apply_recommendations':
            icon = TrendingDown; title = 'Optimisations applied';
            lines = (r.applied || []).length ? r.applied : ['Nothing new to apply'];
            break;
        case 'set_autopilot':
            icon = Cpu; title = `Autopilot ${r.autopilot ? 'ON' : 'OFF'}`;
            lines = r.immediateActions?.length ? r.immediateActions : [r.autopilot ? 'Watching load & tariff' : 'Manual control'];
            break;
        case 'balance_load':
            icon = Scale; title = 'Load balanced';
            lines = r.actions?.length ? [`${r.before} → ${r.after} kW (limit ${r.limitKw} kW)`] : [`${r.after} kW · within limit`];
            break;
        case 'set_load_limit':
            icon = Gauge; title = `Load limit ${r.maxLoadKw} kW`;
            lines = [r.loadNowKw != null ? `Load now ${r.loadNowKw} kW` : 'Saved'];
            break;
        default: break;
    }
    const shed = r.loadManagement?.actions || (action.tool === 'balance_load' || action.tool === 'set_load_limit' ? (r.actions || r.immediateActions || []) : []);
    const Icon = failed ? AlertTriangle : icon;
    return (
        <div className={`ai-action-card ${failed ? 'failed' : ''}`}>
            <div className="ai-action-icon"><Icon size={16} /></div>
            <div className="ai-action-body">
                <div className="ai-action-title">{title}{!failed && <CheckCircle2 size={13} className="ai-action-ok" />}</div>
                {failed ? <div className="ai-action-line">{r.error}</div> : lines.map((l, i) => <div key={i} className="ai-action-line">{l}</div>)}
                {Array.isArray(shed) && shed.length > 0 && typeof shed[0] === 'object' && (
                    <div className="ai-shed-list">
                        <span className="ai-shed-title"><Scale size={12} /> Autopilot load control</span>
                        {(showAll ? shed : shed.slice(0, 5)).map((s, i) => <span key={i} className="ai-shed-item">{s.device}: {s.action}</span>)}
                        {shed.length > 5 && <button className="ai-shed-more" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Show less' : `Show all ${shed.length}`}</button>}
                    </div>
                )}
            </div>
        </div>
    );
};

const AIAssistantWidget = () => {
    const [isOpen, setIsOpen] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [messages, setMessages] = useState(loadSaved);
    const [input, setInput] = useState('');
    const [isThinking, setIsThinking] = useState(false);
    const [unread, setUnread] = useState(0);
    const [listening, setListening] = useState(false);
    const [copied, setCopied] = useState(null);
    const { refresh, load, summary } = useContext(EnergyContext);
    const endRef = useRef(null);
    const inputRef = useRef(null);
    const recognitionRef = useRef(null);
    const SpeechRecognition = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;

    // ── Live automation feed: every autopilot / optimizer / scheduler action appears in the chat ──
    const isOpenRef = useRef(false);
    const chatWindow = useRef({ start: 0, end: 0 }); // actions the user's own chat request triggered are already shown
    useEffect(() => { isOpenRef.current = isOpen; }, [isOpen]);
    useEffect(() => {
        let since = store.get(LOG_KEY) || new Date().toISOString();
        let stopped = false;
        const poll = async () => {
            try {
                const logs = await api(`/optimizer/log?limit=300&sources=optimizer,scheduler&since=${encodeURIComponent(since)}`);
                if (stopped || !logs.length) return;
                // wait until a batch is complete (entries older than 2.5 s) before grouping it
                const ready = logs.filter((e) => Date.now() - new Date(e.createdAt).getTime() > 2500);
                if (!ready.length) return;
                since = ready[0].createdAt;
                store.set(LOG_KEY, since);
                const { start, end } = chatWindow.current;
                const triggeredByChat = (g) => start > 0 && g.ts >= start - 1000 && g.ts <= (end || Date.now()) + 3000;
                const groups = groupLogs([...ready].reverse()).filter((g) => !triggeredByChat(g));
                if (!groups.length) return;
                setMessages((prev) => [...prev, ...groups.map(automationMessage)]);
                if (!isOpenRef.current) setUnread((u) => u + groups.length);
            } catch { /* backend offline — try again next tick */ }
        };
        const first = setTimeout(poll, 1500);
        const t = setInterval(poll, LOG_POLL_MS);
        return () => { stopped = true; clearTimeout(first); clearInterval(t); };
    }, []);

    useEffect(() => {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-50))); } catch { /* storage unavailable */ }
    }, [messages]);

    useEffect(() => {
        if (isOpen) endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, [messages, isOpen, isThinking]);

    const send = useCallback(async (text) => {
        const userMessage = String(text || '').trim();
        if (!userMessage || isThinking) return;
        setInput('');
        const history = messages.filter((m) => !m.system).map(({ role, text: t }) => ({ role, text: t }));
        setMessages((prev) => [...prev, { role: 'user', text: userMessage, ts: Date.now() }]);
        setIsThinking(true);
        chatWindow.current = { start: Date.now(), end: 0 };
        try {
            const res = await api('/ai/chat', { method: 'POST', body: { message: userMessage, history } });
            setMessages((prev) => [...prev, { role: 'assistant', text: res.text, actions: res.actions || [], engine: res.engine, ts: Date.now() }]);
            if (!isOpen) setUnread((u) => u + 1);
            if (res.actions?.length) refresh();
        } catch (e) {
            setMessages((prev) => [...prev, { role: 'assistant', system: true, error: true, text: `Something went wrong: ${e.message}`, retry: userMessage, ts: Date.now() }]);
        } finally {
            chatWindow.current.end = Date.now();
            setIsThinking(false);
            inputRef.current?.focus();
        }
    }, [isThinking, messages, isOpen, refresh]);

    const toggleVoice = () => {
        if (!SpeechRecognition) return;
        if (listening) { recognitionRef.current?.stop(); return; }
        const rec = new SpeechRecognition();
        rec.lang = 'en-IN';
        rec.interimResults = true;
        rec.onresult = (e) => {
            const transcript = Array.from(e.results).map((r) => r[0].transcript).join('');
            setInput(transcript);
            if (e.results[e.results.length - 1].isFinal) { rec.stop(); send(transcript); }
        };
        rec.onend = () => setListening(false);
        rec.onerror = () => setListening(false);
        recognitionRef.current = rec;
        setListening(true);
        rec.start();
    };

    // Direct API call: instant and works even when Gemini is overloaded
    const [autoBusy, setAutoBusy] = useState(false);
    const [autoOverride, setAutoOverride] = useState(null); // optimistic state until the next poll
    const autopilotOn = autoOverride ?? load?.autopilot;
    const toggleAutopilot = async () => {
        if (autoBusy) return;
        const enable = !autopilotOn;
        setAutoBusy(true); setAutoOverride(enable);
        try {
            const s = await api('/optimizer/settings', { method: 'PUT', body: { autoOptimize: enable } });
            const acts = s.immediateActions || [];
            setMessages((prev) => [...prev, {
                role: 'assistant', ts: Date.now(),
                text: enable
                    ? `🤖 **Autopilot ON** — limit ${s.maxLoadKw} kW. I'll keep the load under it (defer flexible loads, turn down heavy devices, then switch off non-essentials) and shift EV chargers/heaters out of peak hours.${acts.length ? `\nDone now:\n${acts.slice(0, 6).map((a) => `• ${a}`).join('\n')}${acts.length > 6 ? `\n• …and ${acts.length - 6} more` : ''}` : '\nNothing needs changing right now.'}`
                    : '🤖 **Autopilot OFF** — I will not change devices automatically.',
            }]);
            await refresh();
        } catch (e) {
            setAutoOverride(null);
            setMessages((prev) => [...prev, { role: 'assistant', system: true, error: true, text: `Could not change autopilot: ${e.message}`, ts: Date.now() }]);
        } finally {
            setAutoBusy(false);
            setTimeout(() => setAutoOverride(null), 8000); // hand back to the live value
        }
    };

    const clearChat = () => setMessages([{ ...WELCOME, ts: Date.now() }]);

    const copy = async (text, i) => {
        try { await navigator.clipboard.writeText(text); setCopied(i); setTimeout(() => setCopied(null), 1500); } catch { /* clipboard blocked */ }
    };

    const onKeyDown = (e) => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(input); }
    };

    const open = () => { setIsOpen(true); setUnread(0); setTimeout(() => inputRef.current?.focus(), 50); };

    const last = messages[messages.length - 1];
    const lastTool = last?.role === 'assistant' && last.actions?.length ? last.actions[last.actions.length - 1].tool : 'default';
    const followUps = messages.length > 1 && !isThinking ? (FOLLOW_UPS[lastTool] || FOLLOW_UPS.default) : [];
    const loadPct = Math.min(100, load?.utilisationPct || 0);
    const loadTone = load?.overloaded ? 'danger' : loadPct >= 80 ? 'warn' : 'ok';
    const showWelcome = messages.length <= 1;

    return (
        <>
            {!isOpen && (
                <button className="ai-fab" onClick={open} aria-label="Open AI Assistant">
                    <span className="ai-fab-ring" />
                    <Sparkles size={24} />
                    {unread > 0 && <span className="ai-fab-badge">{unread}</span>}
                    {load?.overloaded && <span className="ai-fab-alert" title="Load over limit" />}
                </button>
            )}

            {isOpen && (
                <div className={`ai-chat ${expanded ? 'expanded' : ''}`} role="dialog" aria-label="EnergiSync AI assistant">
                    <header className="ai-chat-head">
                        <div className="ai-head-top">
                            <div className="ai-avatar"><Bot size={20} /></div>
                            <div className="ai-head-title">
                                <h3>EnergiSync AI</h3>
                                <span className="ai-head-sub"><span className="ai-online-dot" /> {isThinking ? 'Working on it…' : 'Online · controls your home'}</span>
                            </div>
                            <div className="ai-head-actions">
                                <button onClick={clearChat} title="Clear chat" aria-label="Clear chat"><Trash2 size={16} /></button>
                                <button onClick={() => setExpanded((v) => !v)} title={expanded ? 'Shrink' : 'Expand'} aria-label="Resize chat">
                                    {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                                </button>
                                <button onClick={() => setIsOpen(false)} title="Close" aria-label="Close chat"><X size={18} /></button>
                            </div>
                        </div>
                        <div className="ai-head-stats">
                            <div className={`ai-load ${loadTone}`}>
                                <div className="ai-load-row">
                                    <span><Gauge size={13} /> {load ? `${load.kw} kW` : '—'}</span>
                                    <span className="ai-load-limit">{load?.limitKw ? `limit ${load.limitKw} kW` : 'no limit'}</span>
                                </div>
                                <div className="ai-load-bar"><div style={{ width: `${loadPct}%` }} /></div>
                            </div>
                            {summary?.currentTariff && (
                                <span className="ai-pill" style={{ '--pill': summary.currentTariff.color }}>
                                    {summary.currentTariff.label} ₹{summary.currentTariff.rate}
                                </span>
                            )}
                            <button className={`ai-switch ${autopilotOn ? 'on' : ''}`} onClick={toggleAutopilot} disabled={autoBusy} title={autopilotOn ? 'Autopilot on — click to turn off' : 'Autopilot off — click to turn on'} aria-pressed={Boolean(autopilotOn)}>
                                <span className="ai-switch-knob" /> Autopilot
                            </button>
                        </div>
                    </header>

                    <div className="ai-messages">
                        {messages.map((msg, i) => (
                            <div key={i} className={`ai-row ${msg.role} ${msg.error ? 'error' : ''} ${msg.automation ? 'auto' : ''}`}>
                                {msg.role === 'assistant' && <div className="ai-row-avatar"><Sparkles size={14} /></div>}
                                <div className="ai-bubble-wrap">
                                    <div className="ai-bubble">
                                        {msg.automation ? <AutomationCard a={msg.automation} /> : <RichText text={msg.text} />}
                                        {msg.actions?.length > 0 && (
                                            <div className="ai-actions">
                                                {msg.actions.map((a, j) => <ActionCard key={j} action={a} />)}
                                            </div>
                                        )}
                                        {msg.retry && <button className="ai-retry" onClick={() => send(msg.retry)}>Retry</button>}
                                    </div>
                                    <div className="ai-meta">
                                        <span>{timeLabel(msg.ts || Date.now())}</span>
                                        {msg.engine && <span className="ai-engine">{msg.engine === 'rules' ? 'rule engine' : 'Gemini'}</span>}
                                        {msg.automation && <span className="ai-engine auto">automatic</span>}
                                        {msg.role === 'assistant' && i > 0 && (
                                            <button className="ai-copy" onClick={() => copy(msg.text, i)} aria-label="Copy reply">
                                                {copied === i ? <Check size={12} /> : <Copy size={12} />}
                                            </button>
                                        )}
                                    </div>
                                </div>
                            </div>
                        ))}

                        {showWelcome && (
                            <div className="ai-quick-grid">
                                {QUICK_ACTIONS.map((q) => (
                                    <button key={q.title} className={`ai-quick ${q.tone}`} onClick={() => send(q.prompt)}>
                                        <q.icon size={18} />
                                        <span>{q.title}</span>
                                    </button>
                                ))}
                            </div>
                        )}

                        {isThinking && (
                            <div className="ai-row assistant">
                                <div className="ai-row-avatar"><Sparkles size={14} /></div>
                                <div className="ai-bubble ai-typing"><span /><span /><span /></div>
                            </div>
                        )}
                        <div ref={endRef} />
                    </div>

                    {followUps.length > 0 && (
                        <div className="ai-chips">
                            {followUps.map((f) => <button key={f} onClick={() => send(f)}>{f}</button>)}
                        </div>
                    )}

                    <form className="ai-composer" onSubmit={(e) => { e.preventDefault(); send(input); }}>
                        <textarea
                            ref={inputRef}
                            rows={1}
                            placeholder={listening ? 'Listening…' : 'Ask or command — e.g. "turn off the AC"'}
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            onKeyDown={onKeyDown}
                            disabled={isThinking}
                            maxLength={1000}
                        />
                        {SpeechRecognition && (
                            <button type="button" className={`ai-mic ${listening ? 'live' : ''}`} onClick={toggleVoice} aria-label="Voice input" disabled={isThinking}>
                                {listening ? <MicOff size={18} /> : <Mic size={18} />}
                            </button>
                        )}
                        <button type="submit" className="ai-send" disabled={!input.trim() || isThinking} aria-label="Send">
                            <Send size={18} />
                        </button>
                    </form>
                </div>
            )}
        </>
    );
};

export default AIAssistantWidget;
