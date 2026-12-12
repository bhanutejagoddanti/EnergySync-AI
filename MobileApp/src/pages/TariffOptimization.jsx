import { useState, useEffect, useCallback, useContext } from 'react';
import { EnergyContext } from '../context/EnergyContext';
import { api } from '../api';
import {
    TrendingDown,
    Clock,
    DollarSign,
    Zap,
    AlertCircle,
    CheckCircle,
    Calendar,
    ArrowRight,
    Info,
    LayoutGrid,
    MessageSquare,
    Sparkles,
    Activity
} from 'lucide-react';
import {
    BarChart,
    Bar,
    AreaChart,
    Area,
    LineChart,
    Line,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer,
    Legend,
    Cell
} from 'recharts';
import './TariffOptimization.css';

const fmtTime = (d) => new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

const TariffOptimization = () => {
    const { refresh, load } = useContext(EnergyContext);
    const [limitInput, setLimitInput] = useState('');
    const [balanceMsg, setBalanceMsg] = useState('');
    const [currentTime, setCurrentTime] = useState(new Date());
    const [showSuccess, setShowSuccess] = useState(null);
    const [recommendations, setRecommendations] = useState([]);
    const [savingsHistory, setSavingsHistory] = useState([]);
    const [allEquipment, setAllEquipment] = useState([]);
    const [tariff, setTariff] = useState(null);
    const [settings, setSettings] = useState(null);
    const [log, setLog] = useState([]);
    const [aiAdvice, setAiAdvice] = useState(null);
    const [loadingAdvice, setLoadingAdvice] = useState(false);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        const timer = setInterval(() => setCurrentTime(new Date()), 60000);
        return () => clearInterval(timer);
    }, []);

    const fetchData = useCallback(async () => {
        try {
            const [rec, sav, eq, tf, st, lg] = await Promise.all([
                api('/optimizer/recommendations'), api('/equipment/optimization/savings'), api('/equipment'),
                api('/analytics/tariff'), api('/optimizer/settings'), api('/optimizer/log?limit=15'),
            ]);
            setRecommendations(rec); setSavingsHistory(sav); setAllEquipment(eq); setTariff(tf); setSettings(st); setLog(lg);
        } catch (error) {
            console.error('Error fetching optimization data:', error);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        const first = setTimeout(fetchData, 0);
        const interval = setInterval(fetchData, 30000);
        return () => { clearTimeout(first); clearInterval(interval); };
    }, [fetchData]);

    const generateAiAdvice = async () => {
        setLoadingAdvice(true);
        try { setAiAdvice((await api('/ai/advice', { method: 'POST', body: {} })).text); } catch (error) { console.error('Error fetching AI advice:', error); }
        finally { setLoadingAdvice(false); }
    };

    const tariffData = (tariff?.hourly || []).map((b) => ({
        hour: `${String(b.hour).padStart(2, '0')}:00`, rate: b.rate, type: b.label, color: b.color,
    }));
    const currentTariff = tariffData[currentTime.getHours()] || { hour: '', rate: 0, type: '…', color: 'gray' };

    const scheduledItems = recommendations.filter((r) => r.applied).map((r) => r.id);

    const handleSchedule = async (id) => {
        try {
            await api(`/optimizer/apply/${id}`, { method: 'POST' });
            setShowSuccess(id);
            setTimeout(() => setShowSuccess(null), 3000);
            await Promise.all([fetchData(), refresh()]);
        } catch (error) {
            alert(error.message);
        }
    };

    const applyAll = async () => {
        setBusy(true);
        try { await api('/optimizer/apply-all', { method: 'POST', body: {} }); await Promise.all([fetchData(), refresh()]); } catch (e) { alert(e.message); }
        setBusy(false);
    };

    const toggleAutopilot = async () => {
        try {
            const s = await api('/optimizer/settings', { method: 'PUT', body: { autoOptimize: !settings?.autoOptimize } });
            setSettings(s);
            fetchData();
        } catch (e) { alert(e.message); }
    };

    const saveLimit = async () => {
        const v = Number(limitInput);
        if (!(v >= 0 && v <= 100)) return alert('Enter a load limit between 0 and 100 kW (0 disables it)');
        try {
            const s = await api('/optimizer/settings', { method: 'PUT', body: { maxLoadKw: v } });
            setSettings(s); setLimitInput('');
            await Promise.all([fetchData(), refresh()]);
        } catch (e) { alert(e.message); }
    };

    const balanceNow = async () => {
        try {
            const r = await api('/optimizer/balance', { method: 'POST', body: {} });
            setBalanceMsg(r.actions.length ? `Load ${r.before} → ${r.after} kW: ${r.actions.map((a) => `${a.device} ${a.action}`).join(', ')}` : `Load ${r.after} kW is already within the ${r.limitKw} kW limit`);
            setTimeout(() => setBalanceMsg(''), 8000);
            await Promise.all([fetchData(), refresh()]);
        } catch (e) { alert(e.message); }
    };

    const loadPct = Math.min(100, load?.utilisationPct || 0);
    const loadColor = loadPct >= 100 ? 'var(--danger)' : loadPct >= 80 ? 'var(--warning)' : 'var(--success)';

    const totalPotentialSavings = Math.round(recommendations.filter((r) => !r.applied).reduce((sum, rec) => sum + rec.savings, 0));

    if (loading) return <div className="loading-container">Analyzing usage patterns...</div>;

    return (
        <div className="tariff-optimization">
            <div className="page-header">
                <div>
                    <h1>Tariff Optimization</h1>
                    <p className="text-secondary">Maximize savings with smart scheduling based on dynamic tariff rates</p>
                </div>
                <div className="live-status-pill glass">
                    <span className="pulse-icon" style={{ backgroundColor: currentTariff.color }}></span>
                    <span className="live-label">LIVE RATE:</span>
                    <span className="live-value">₹{currentTariff.rate.toFixed(1)}/kWh</span>
                    <span className="live-type" style={{ color: currentTariff.color }}>({currentTariff.type})</span>
                </div>
            </div>

            {/* Savings Summary */}
            <div className="savings-summary">
                <div className="summary-card-large card-glass">
                    <div className="summary-header">
                        <div className="summary-icon-large">
                            <TrendingDown size={32} />
                        </div>
                        <div>
                            <h2>Potential Monthly Savings</h2>
                            <p className="text-secondary">By optimizing appliance schedules</p>
                        </div>
                    </div>
                    <div className="summary-amount">
                        <span className="currency">₹</span>
                        <span className="amount">{totalPotentialSavings.toLocaleString('en-IN')}</span>
                        <span className="period">/month</span>
                    </div>
                    <div className="summary-breakdown">
                        <div className="breakdown-item">
                            <span className="breakdown-label">Daily Savings</span>
                            <span className="breakdown-value text-success">₹{Math.round(totalPotentialSavings / 30).toLocaleString('en-IN')}</span>
                        </div>
                        <div className="breakdown-item">
                            <span className="breakdown-label">Yearly Projection</span>
                            <span className="breakdown-value text-success">₹{(totalPotentialSavings * 12).toLocaleString('en-IN')}</span>
                        </div>
                    </div>
                </div>
            </div>

            <div className="chart-grid">
                {/* Tariff Rate Chart */}
                <div className="chart-section card-glass">
                    <div className="section-header">
                        <h3><Clock size={18} /> Time-of-Day Tariff</h3>
                        <div className="tariff-legend">
                            <span className="legend-item"><span className="dot off-peak"></span> Off-Peak</span>
                            <span className="legend-item"><span className="dot normal"></span> Normal</span>
                            <span className="legend-item"><span className="dot peak"></span> Peak</span>
                        </div>
                    </div>
                    <ResponsiveContainer width="100%" height={250}>
                        <BarChart data={tariffData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                            <XAxis dataKey="hour" stroke="var(--text-tertiary)" fontSize={12} />
                            <YAxis stroke="var(--text-tertiary)" fontSize={12} unit="₹" />
                            <Tooltip
                                contentStyle={{
                                    backgroundColor: 'var(--bg-card-dark)',
                                    border: '1px solid var(--border-color)',
                                    borderRadius: 'var(--radius-md)',
                                    fontSize: '12px'
                                }}
                            />
                            <Bar dataKey="rate" radius={[4, 4, 0, 0]}>
                                {tariffData.map((entry, index) => (
                                    <Cell
                                        key={`cell-${index}`}
                                        fill={entry.color}
                                        fillOpacity={currentTariff.hour === entry.hour ? 1 : 0.6}
                                        stroke={currentTariff.hour === entry.hour ? '#fff' : 'none'}
                                        strokeWidth={2}
                                    />
                                ))}
                            </Bar>
                        </BarChart>
                    </ResponsiveContainer>
                </div>

                {/* Savings Comparison */}
                <div className="chart-section card-glass">
                    <div className="section-header">
                        <h3><Zap size={18} /> Cost Reduction</h3>
                        <span className="badge badge-success">Dynamic Trend</span>
                    </div>
                    <ResponsiveContainer width="100%" height={250}>
                        <AreaChart data={savingsHistory}>
                            <defs>
                                <linearGradient id="colorCurrent" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="5%" stopColor="hsl(0, 84%, 60%)" stopOpacity={0.1} />
                                    <stop offset="95%" stopColor="hsl(0, 84%, 60%)" stopOpacity={0} />
                                </linearGradient>
                                <linearGradient id="colorOptimized" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="5%" stopColor="hsl(142, 71%, 45%)" stopOpacity={0.3} />
                                    <stop offset="95%" stopColor="hsl(142, 71%, 45%)" stopOpacity={0} />
                                </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
                            <XAxis dataKey="month" stroke="var(--text-tertiary)" fontSize={12} />
                            <YAxis stroke="var(--text-tertiary)" fontSize={12} unit="₹" />
                            <Tooltip
                                contentStyle={{
                                    backgroundColor: 'var(--bg-card-dark)',
                                    border: '1px solid var(--border-color)',
                                    borderRadius: 'var(--radius-md)',
                                    fontSize: '12px'
                                }}
                            />
                            <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }} />
                            <Area
                                type="monotone"
                                dataKey="current"
                                stroke="hsl(0, 84%, 60%)"
                                strokeWidth={2}
                                fill="url(#colorCurrent)"
                                name="Current Cost"
                            />
                            <Area
                                type="monotone"
                                dataKey="optimized"
                                stroke="hsl(142, 71%, 45%)"
                                strokeWidth={2}
                                fill="url(#colorOptimized)"
                                name="AI Optimized"
                            />
                        </AreaChart>
                    </ResponsiveContainer>
                </div>
            </div>

            {/* Recommendations */}
            {/* Load management */}
            <div className="device-inventory-section card-glass">
                <div className="section-header">
                    <div>
                        <h3><Activity size={18} /> Load Management</h3>
                        <p className="text-secondary">With Autopilot on, when total load goes over the limit EnergiSync defers flexible loads, turns down heavy devices, then switches off non-essential devices. Essential and safety devices are never touched.</p>
                    </div>
                    <span className={`badge ${load?.overloaded ? 'badge-warning' : 'badge-success'}`}>{load?.overloaded ? 'Over limit' : 'Within limit'}</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 32, fontWeight: 700 }}>{load?.kw ?? '—'} kW</span>
                    <span className="text-secondary">of {settings?.maxLoadKw || '∞'} kW limit · heaviest: {load?.heaviest?.map((h) => `${h.name} (${h.watts} W)`).join(', ') || 'none'}</span>
                </div>
                <div style={{ height: 10, borderRadius: 6, background: 'var(--bg-tertiary)', overflow: 'hidden', margin: '12px 0 16px' }}>
                    <div style={{ width: `${loadPct}%`, height: '100%', background: loadColor, transition: 'width .6s ease' }} />
                </div>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                    <input type="number" min="0" max="100" step="0.5" placeholder={`Limit (kW) — now ${settings?.maxLoadKw ?? ''}`} value={limitInput} onChange={(e) => setLimitInput(e.target.value)}
                        style={{ padding: '10px 12px', borderRadius: 10, border: '1px solid var(--border-color)', background: 'var(--bg-secondary)', color: 'var(--text-primary)', width: 210 }} />
                    <button className="btn btn-secondary" onClick={saveLimit} disabled={limitInput === ''}>Set limit</button>
                    <button className="btn btn-primary" onClick={balanceNow}><Zap size={16} /> Balance load now</button>
                    <button className={`btn ${settings?.autoOptimize ? 'btn-success' : 'btn-secondary'}`} onClick={toggleAutopilot} disabled={!settings}><Sparkles size={16} /> Autopilot: {settings?.autoOptimize ? 'ON' : 'OFF'}</button>
                </div>
                {balanceMsg && <p className="text-success" style={{ marginTop: 12 }}>{balanceMsg}</p>}
            </div>

            <div className="recommendations-section">
                <div className="section-header">
                    <div>
                        <h3>Smart Scheduling Recommendations</h3>
                        <p className="text-secondary">AI-driven suggestions based on your real usage patterns</p>
                    </div>
                    <button
                        className="btn btn-primary"
                        onClick={applyAll}
                        disabled={busy || scheduledItems.length === recommendations.length || recommendations.length === 0}
                    >
                        <CheckCircle size={18} />
                        {busy ? 'Applying…' : 'Apply All Optimizations'}
                    </button>
                    <button className={`btn ${settings?.autoOptimize ? 'btn-success' : 'btn-secondary'}`} onClick={toggleAutopilot} disabled={!settings} title="Automatically defer flexible loads and enforce AC comfort setpoint during peak hours">
                        <Sparkles size={18} />
                        Autopilot: {settings?.autoOptimize ? 'ON' : 'OFF'}
                    </button>
                </div>

                <div className="recommendations-grid">
                    {recommendations.length > 0 ? recommendations.map((rec) => (
                        <div key={rec.id} className={`recommendation-card card-glass priority-${rec.priority} ${scheduledItems.includes(rec.id) ? 'scheduled' : ''}`}>
                            <div className="recommendation-header">
                                <div className="recommendation-title">
                                    <h4>{rec.appliance}</h4>
                                    <span className={`priority-badge`}>
                                        {rec.priority.toUpperCase()} PRIORITY
                                    </span>
                                </div>
                                {scheduledItems.includes(rec.id) && (
                                    <div className="success-badge scale-in">
                                        <CheckCircle size={14} /> Scheduled
                                    </div>
                                )}
                            </div>

                            <div className="recommendation-body">
                                <div className="time-comparison">
                                    <div className="time-block current">
                                        <span className="time-label">CURRENT</span>
                                        <div className="time-value">
                                            <span>{rec.currentTime}</span>
                                        </div>
                                        <span className="cost-value">₹{rec.currentCost}</span>
                                    </div>

                                    <div className="arrow-container">
                                        <ArrowRight size={20} className="arrow-icon" />
                                        <div className="savings-label">SAVE ₹{Math.round(rec.savings)}/mo</div>
                                    </div>

                                    <div className="time-block suggested">
                                        <span className="time-label">OPTIMIZED</span>
                                        <div className="time-value">
                                            <span>{rec.suggestedTime}</span>
                                        </div>
                                        <span className="cost-value text-success">₹{rec.optimizedCost}</span>
                                    </div>
                                </div>

                                <div className="recommendation-footer">
                                    <div className="savings-info">
                                        <Info size={14} />
                                        <span>{rec.title} · ₹{Math.round(rec.savings).toLocaleString('en-IN')}/month</span>
                                    </div>
                                    <div className="recommendation-actions">
                                        {!scheduledItems.includes(rec.id) ? (
                                            <button
                                                className="btn-success-glass"
                                                onClick={() => handleSchedule(rec.id, rec.recommendedTime)}
                                            >
                                                <Calendar size={14} />
                                                {rec.actionLabel || 'Apply'}
                                            </button>
                                        ) : (
                                            <button className="btn-ghost" disabled>
                                                Applied
                                            </button>
                                        )}
                                    </div>
                                </div>
                            </div>

                            {showSuccess === rec.id && (
                                <div className="toast-notification">
                                    ✅ Shift scheduled for {rec.suggestedTime}
                                </div>
                            )}
                        </div>
                    )) : (
                        <div className="empty-recommendations card-glass">
                            <p>No optimization recommendations currently. Your usage is already highly efficient!</p>
                        </div>
                    )}
                </div>
            </div>

            {/* AI Optimization Ideas Section */}
            <div className="ai-advice-section">
                <div className="section-header">
                    <div>
                        <h3><Sparkles size={20} className="text-secondary-blue" /> AI Optimization Insights</h3>
                        <p className="text-secondary">Custom energy strategy generated by our intelligence engine</p>
                    </div>
                    <button
                        className={`btn ${loadingAdvice ? 'btn-ghost' : 'btn-primary-glass'}`}
                        onClick={generateAiAdvice}
                        disabled={loadingAdvice}
                    >
                        {loadingAdvice ? 'Analyzing...' : 'Generate New Insights'}
                    </button>
                </div>

                {aiAdvice && (
                    <div className="ai-advice-card card-glass scale-in">
                        <div className="advice-content">
                            <MessageSquare size={24} className="advice-quote-icon" />
                            <div className="advice-text">
                                {aiAdvice.split('\n').map((line, i) => (
                                    <p key={i}>{line}</p>
                                ))}
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {/* Device Inventory Table Section */}
            <div className="device-inventory-section card-glass">
                <div className="section-header">
                    <h3><LayoutGrid size={18} /> Device Energy Inventory</h3>
                    <span className="badge badge-primary">Top {Math.min(15, allEquipment.filter((e) => e.status).length)} running of {allEquipment.length} devices</span>
                </div>
                <div className="table-responsive">
                    <table className="device-table">
                        <thead>
                            <tr>
                                <th>Device</th>
                                <th>Zone</th>
                                <th>Type</th>
                                <th>Power (W)</th>
                                <th>Real-time Value</th>
                                <th>Status</th>
                                <th>Est. Cost/hr</th>
                            </tr>
                        </thead>
                        <tbody>
                            {allEquipment.filter((e) => e.status).sort((a, b) => (b.currentWatts ?? b.power) - (a.currentWatts ?? a.power)).slice(0, 15).map(eq => (
                                <tr key={eq.id}>
                                    <td>
                                        <div className="device-cell">
                                            <Activity size={14} className={eq.status ? 'text-success' : 'text-secondary'} />
                                            {eq.name}
                                        </div>
                                    </td>
                                    <td className="text-secondary">{eq.zone}</td>
                                    <td><span className="type-pill">{eq.type}</span></td>
                                    <td className="font-mono">{eq.power}W</td>
                                    <td>
                                        <div className="value-cell">
                                            {eq.status ? (
                                                <span className="text-primary font-bold">
                                                    {eq.unit ? `${eq.value}${eq.unit === 'Level' ? ' (Lvl)' : eq.unit}` : 'On'}
                                                </span>
                                            ) : (
                                                <span className="text-tertiary">--</span>
                                            )}
                                        </div>
                                    </td>
                                    <td>
                                        <div className={`status-dot-group ${eq.status ? 'active' : 'inactive'}`}>
                                            <span className="status-dot"></span>
                                            {eq.status ? 'RUNNING' : 'STANDBY'}
                                        </div>
                                    </td>
                                    <td className="font-mono">
                                        ₹{(((eq.currentWatts ?? eq.power) / 1000) * currentTariff.rate).toFixed(2)}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Automation activity log */}
            <div className="device-inventory-section card-glass">
                <div className="section-header">
                    <h3><Activity size={18} /> Automation Activity</h3>
                    <span className="badge badge-primary">AI · Optimizer · Scheduler</span>
                </div>
                {log.length === 0 ? (
                    <p className="text-secondary">No automated actions yet. Apply a recommendation, enable Autopilot or ask the AI assistant to control a device.</p>
                ) : (
                    <div className="table-responsive">
                        <table className="device-table">
                            <thead><tr><th>When</th><th>Source</th><th>Device</th><th>Action</th><th>Est. saving</th></tr></thead>
                            <tbody>
                                {log.map((l) => (
                                    <tr key={l._id}>
                                        <td className="text-secondary">{fmtTime(l.createdAt)}</td>
                                        <td><span className="type-pill">{l.source}</span></td>
                                        <td>{l.equipmentName}</td>
                                        <td>{l.detail}</td>
                                        <td className="font-mono">{l.estimatedSavings ? `₹${l.estimatedSavings}` : '—'}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {/* Info Banner */}
            <div className="info-banner card-glass">
                <AlertCircle size={24} className="text-primary" />
                <div className="info-content">
                    <h4>AI Optimization Engine</h4>
                    <p>
                        Your smart home profile is being analyzed in real-time. By shifting high-power loads to off-peak windows (22:00 - 06:00),
                        you can reduce your carbon footprint while significantly lowering your monthly bill.
                    </p>
                </div>
            </div>
        </div>
    );
};

export default TariffOptimization;
