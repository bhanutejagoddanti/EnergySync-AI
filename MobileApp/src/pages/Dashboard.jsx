import { useContext, useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { EnergyContext } from '../context/EnergyContext';
import { Zap, TrendingDown, TrendingUp, IndianRupee, Leaf, Clock, Power, Sparkles, CheckCircle, Loader2 } from 'lucide-react';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, Legend } from 'recharts';
import { api, inr, num, pct } from '../api';
import './Dashboard.css';

const COLORS = ['hsl(210, 100%, 56%)', 'hsl(142, 71%, 45%)', 'hsl(25, 95%, 53%)', 'hsl(45, 93%, 58%)', 'hsl(271, 76%, 53%)', 'hsl(340, 82%, 52%)', 'hsl(180, 60%, 45%)', 'hsl(0, 0%, 55%)'];
const tooltipStyle = { backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md)' };

const Dashboard = () => {
    const { currentPower, equipmentList, updateDevice, energyHistory, summary, refresh, load: loadStatus } = useContext(EnergyContext);
    const [range, setRange] = useState('24h');
    const [series, setSeries] = useState([]);
    const [devices, setDevices] = useState([]);
    const [recs, setRecs] = useState([]);
    const [insight, setInsight] = useState('');
    const [busy, setBusy] = useState(null);
    const [blocks, setBlocks] = useState([]);

    const load = useCallback(async () => {
        try {
            const [ts, dv, rc, ov] = await Promise.all([
                api(`/analytics/timeseries?range=${range}`),
                api('/analytics/devices?range=30d'),
                api('/optimizer/recommendations'),
                api('/campus/overview').catch(() => null),
            ]);
            if (ov) setBlocks(ov.blocks);
            setSeries(ts.points);
            setDevices(dv);
            setRecs(rc);
        } catch (e) { console.error(e); }
    }, [range]);

    useEffect(() => {
        const first = setTimeout(load, 0);
        const t = setInterval(load, 60000);
        return () => { clearTimeout(first); clearInterval(t); };
    }, [load]);
    useEffect(() => { api('/ai/insight').then((r) => setInsight(r.text)).catch(() => {}); }, []);

    const applyRec = async (id) => {
        setBusy(id);
        try { await api(`/optimizer/apply/${id}`, { method: 'POST' }); await Promise.all([load(), refresh()]); } catch (e) { alert(e.message); }
        setBusy(null);
    };

    const activeCount = equipmentList.filter((e) => e.status).length;
    const topDevices = equipmentList.filter((e) => e.status).sort((a, b) => (b.currentWatts ?? b.power) - (a.currentWatts ?? a.power)).slice(0, 8);
    const pie = devices.filter((d) => d.kwh > 0).slice(0, 7).map((d, i) => ({ name: d.name, value: d.kwh, color: COLORS[i % COLORS.length] }));
    const others = devices.filter((d) => d.kwh > 0).slice(7).reduce((s, d) => s + d.kwh, 0);
    if (others > 0) pie.push({ name: 'Others', value: Number(others.toFixed(2)), color: COLORS[7] });
    const pieTotal = pie.reduce((s, p) => s + p.value, 0) || 1;
    const openRecs = recs.filter((r) => !r.applied);
    const potential = openRecs.reduce((s, r) => s + r.savings, 0);

    const stats = [
        {
            title: 'Live Usage', value: `${currentPower} kW`, sub: `${activeCount} of ${equipmentList.length} on${loadStatus?.limitKw ? ` · ${loadStatus.utilisationPct}% of ${loadStatus.limitKw} kW limit` : ''}`,
            trend: loadStatus?.overloaded ? 'up' : undefined,
            icon: Zap, color: 'var(--secondary-blue)', bgColor: 'rgba(59, 130, 246, 0.1)',
        },
        {
            title: "Today's Cost", value: inr(summary?.today.cost), sub: `${num(summary?.today.kwh)} kWh · ${pct(summary?.today.costChangePct)} vs yesterday`,
            trend: summary?.today.costChangePct > 0 ? 'up' : 'down', icon: IndianRupee, color: 'var(--primary-green)', bgColor: 'rgba(34, 197, 94, 0.1)',
        },
        {
            title: 'Projected Bill', value: inr(summary?.month.projectedBill), sub: `${summary?.month.label || ''} · budget ${inr(summary?.month.budget)}`,
            trend: summary && summary.month.projectedBill > summary.month.budget ? 'up' : 'down', icon: Clock, color: 'var(--accent-orange)', bgColor: 'rgba(251, 146, 60, 0.1)',
        },
        {
            title: 'Savings Potential', value: `${inr(potential)}/mo`, sub: summary?.month.savingsAchieved ? `${inr(summary.month.savingsAchieved)} saved by automation this month` : `${openRecs.length} optimisation(s) available`,
            trend: 'down', icon: Leaf, color: 'var(--success)', bgColor: 'rgba(34, 197, 94, 0.1)',
        },
    ];

    const chartData = range === 'live' ? energyHistory : series;

    return (
        <div className="dashboard-container">
            <div className="dashboard-header">
                <div>
                    <h1>Dashboard</h1>
                    <p className="text-secondary">
                        Your home energy at a glance
                        {summary && (
                            <span className="badge" style={{ fontSize: '10px', marginLeft: '10px', background: summary.currentTariff.color, color: '#111' }}>
                                {summary.currentTariff.label} tariff · ₹{summary.currentTariff.rate}/kWh
                            </span>
                        )}
                    </p>
                </div>
                <div className="header-actions">
                    {['live', '24h', '7d', '30d'].map((r) => (
                        <button key={r} className={`btn ${range === r ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setRange(r)}>
                            {r === 'live' ? 'Live' : r === '24h' ? '24 Hours' : r === '7d' ? '7 Days' : '30 Days'}
                        </button>
                    ))}
                </div>
            </div>

            {insight && (
                <div className="recommendations card-glass" style={{ marginBottom: 'var(--spacing-lg, 24px)', display: 'flex', gap: 12, alignItems: 'center' }}>
                    <Sparkles size={22} style={{ color: 'var(--primary-green)', flexShrink: 0 }} />
                    <p style={{ margin: 0 }}>{insight}</p>
                </div>
            )}

            <div className="stats-grid">
                {stats.map((stat) => (
                    <div key={stat.title} className="stat-card card-glass">
                        <div className="stat-icon" style={{ backgroundColor: stat.bgColor }}>
                            <stat.icon size={24} style={{ color: stat.color }} />
                        </div>
                        <div className="stat-content">
                            <p className="stat-title">{stat.title}</p>
                            <h2 className="stat-value">{summary || stat.title === 'Live Usage' ? stat.value : '…'}</h2>
                            <div className="stat-change">
                                {stat.trend === 'up' ? <TrendingUp size={16} className="text-danger" /> : stat.trend === 'down' ? <TrendingDown size={16} className="text-success" /> : null}
                                <span className="text-secondary">{stat.sub}</span>
                            </div>
                        </div>
                    </div>
                ))}
            </div>

            <div className="charts-grid">
                <div className="chart-card card-glass">
                    <div className="chart-header">
                        <h3>{range === 'live' ? 'Live Power (kW)' : 'Energy Consumption (kWh) by Tariff Band'}</h3>
                        <span className="badge badge-info pulse">{range === 'live' ? 'Real-time' : range}</span>
                    </div>
                    <ResponsiveContainer width="100%" height={300}>
                        {range === 'live' ? (
                            <AreaChart data={chartData}>
                                <defs>
                                    <linearGradient id="colorConsumption" x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="5%" stopColor="hsl(142, 71%, 45%)" stopOpacity={0.3} />
                                        <stop offset="95%" stopColor="hsl(142, 71%, 45%)" stopOpacity={0} />
                                    </linearGradient>
                                </defs>
                                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                                <XAxis dataKey="time" stroke="var(--text-tertiary)" />
                                <YAxis stroke="var(--text-tertiary)" unit=" kW" width={70} />
                                <Tooltip contentStyle={tooltipStyle} />
                                <Area isAnimationActive={false} type="monotone" dataKey="consumption" name="kW" stroke="hsl(142, 71%, 45%)" strokeWidth={2} fill="url(#colorConsumption)" />
                            </AreaChart>
                        ) : (
                            <AreaChart data={chartData}>
                                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                                <XAxis dataKey="label" stroke="var(--text-tertiary)" minTickGap={16} />
                                <YAxis stroke="var(--text-tertiary)" />
                                <Tooltip contentStyle={tooltipStyle} formatter={(v) => `${v} kWh`} />
                                <Legend />
                                <Area type="monotone" stackId="1" dataKey="offPeak" name="Off-Peak" stroke="hsl(142, 71%, 45%)" fill="hsl(142, 71%, 45%)" fillOpacity={0.35} />
                                <Area type="monotone" stackId="1" dataKey="normal" name="Normal" stroke="hsl(45, 93%, 58%)" fill="hsl(45, 93%, 58%)" fillOpacity={0.35} />
                                <Area type="monotone" stackId="1" dataKey="peak" name="Peak" stroke="hsl(0, 84%, 60%)" fill="hsl(0, 84%, 60%)" fillOpacity={0.35} />
                            </AreaChart>
                        )}
                    </ResponsiveContainer>
                </div>

                <div className="chart-card card-glass">
                    <div className="chart-header">
                        <h3>Consumption by Device</h3>
                        <span className="badge badge-warning">Last 30 days</span>
                    </div>
                    <ResponsiveContainer width="100%" height={260}>
                        <PieChart>
                            <Pie data={pie.length ? pie : [{ name: 'No data', value: 1, color: 'hsl(0,0%,25%)' }]} cx="50%" cy="50%" innerRadius={60} outerRadius={100} paddingAngle={3} dataKey="value">
                                {(pie.length ? pie : [{ color: 'hsl(0,0%,25%)' }]).map((entry, i) => <Cell key={i} fill={entry.color} />)}
                            </Pie>
                            <Tooltip contentStyle={tooltipStyle} formatter={(v) => `${v} kWh`} />
                        </PieChart>
                    </ResponsiveContainer>
                    <div className="pie-legend">
                        {pie.map((item) => (
                            <div key={item.name} className="legend-item">
                                <div className="legend-color" style={{ backgroundColor: item.color }}></div>
                                <span className="legend-label">{item.name}</span>
                                <span className="legend-value">{((item.value / pieTotal) * 100).toFixed(1)}%</span>
                            </div>
                        ))}
                    </div>
                </div>
            </div>

            <section className="equipment-section">
                <div className="section-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <h3>Top consumers right now <span className="text-secondary" style={{ fontSize: 13, fontWeight: 400 }}>· {activeCount} of {equipmentList.length} devices on</span></h3>
                    <Link className="btn btn-secondary btn-sm" to="/equipment">Open campus explorer →</Link>
                </div>
                {blocks.length > 0 && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10, marginBottom: 14 }}>
                        {blocks.map((b) => (
                            <Link key={b.block} to={`/equipment?block=${b.block}`} className="card-glass" style={{ padding: '12px 14px', borderRadius: 14, color: 'inherit', textDecoration: 'none' }}>
                                <div style={{ fontWeight: 700 }}>Block {b.block} <span className="text-secondary" style={{ fontWeight: 400, fontSize: 12 }}>{b.name}</span></div>
                                <div className="text-secondary" style={{ fontSize: 12.5, marginTop: 4 }}>{b.on}/{b.devices} on · <b style={{ color: 'var(--text-primary)' }}>{b.liveKw} kW</b> · {Math.round(b.kwhToday)} kWh today</div>
                            </Link>
                        ))}
                    </div>
                )}
                <div className="equipment-list-grid">
                    {topDevices.length === 0 && <p className="text-secondary">Nothing is running right now.</p>}
                    {topDevices.map((eq) => (
                        <div key={eq.id} className={`equipment-card glass ${eq.status ? 'active' : ''}`}>
                            <div className="equipment-header">
                                <div className="equipment-info">
                                    <div className="equipment-icon"><Zap size={24} /></div>
                                    <div className="equipment-details">
                                        <h3>{eq.name.split(' · ').pop()}</h3>
                                        <p>{eq.zone}</p>
                                    </div>
                                </div>
                                <button className={`power-btn ${eq.status ? 'on' : 'off'}`} onClick={() => updateDevice(eq.id, { status: !eq.status })} aria-label={`Toggle ${eq.name}`}>
                                    <Power size={20} />
                                </button>
                            </div>
                            <div className="equipment-stats">
                                <div className="stat"><span>Drawing</span><strong>{num((eq.currentWatts ?? eq.power) / 1000, 2)} kW</strong></div>
                                {eq.unit && <div className="stat"><span>Setting</span><strong>{eq.value}{eq.unit === 'Level' ? ' lvl' : eq.unit}</strong></div>}
                            </div>
                        </div>
                    ))}
                </div>
            </section>

            <div className="recommendations card-glass">
                <h3>Smart Recommendations</h3>
                <div className="recommendation-list">
                    {recs.length === 0 && <p className="text-secondary">No recommendations right now. Your usage is already tariff-friendly.</p>}
                    {recs.slice(0, 4).map((r) => (
                        <div key={r.id} className="recommendation-item">
                            <div className={`recommendation-icon ${r.priority === 'high' ? 'warning' : 'success'}`}>
                                {r.type === 'shift' ? <TrendingDown size={20} /> : <Zap size={20} />}
                            </div>
                            <div className="recommendation-content">
                                <h4>{r.title} · save {inr(r.savings)}/month</h4>
                                <p>{r.description}</p>
                            </div>
                            {r.applied ? (
                                <span className="badge badge-success"><CheckCircle size={12} /> Applied</span>
                            ) : (
                                <button className="btn btn-sm btn-success" disabled={busy === r.id} onClick={() => applyRec(r.id)}>
                                    {busy === r.id ? <Loader2 size={14} className="spin" /> : r.actionLabel}
                                </button>
                            )}
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
};

export default Dashboard;
