import { useEffect, useState, useCallback } from 'react';
import { BarChart3, TrendingUp, TrendingDown, Zap, Calendar, Download, Clock, Award } from 'lucide-react';
import { AreaChart, Area, BarChart, Bar, ComposedChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, Cell } from 'recharts';
import { api, apiUrl, inr, num, pct } from '../api';
import './EnergyInsights.css';

const RANGES = [
    { key: '7d', label: '7 Days' },
    { key: '30d', label: '30 Days' },
    { key: '90d', label: '90 Days' },
    { key: '180d', label: '6 Months' },
];
const BAND_COLOR = { PEAK: 'hsl(0, 84%, 60%)', NORMAL: 'hsl(45, 93%, 58%)', OFF_PEAK: 'hsl(142, 71%, 45%)' };
const tooltipStyle = { backgroundColor: 'var(--bg-card)', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md)' };

const EnergyInsights = () => {
    const [range, setRange] = useState('30d');
    const [summary, setSummary] = useState(null);
    const [series, setSeries] = useState([]);
    const [profile, setProfile] = useState([]);
    const [devices, setDevices] = useState([]);
    const [error, setError] = useState('');
    const [blocks, setBlocks] = useState([]);
    const [showAll, setShowAll] = useState(false);

    const load = useCallback(async () => {
        try {
            const days = parseInt(range, 10);
            api(`/campus/blocks?range=${range}`).then(setBlocks).catch(() => {});
            const [s, ts, hp, dv] = await Promise.all([
                api(`/analytics/summary?range=${range}`),
                api(`/analytics/timeseries?range=${range}&interval=${days > 90 ? 'week' : 'day'}`),
                api(`/analytics/hourly-profile?days=${days}`),
                api(`/analytics/devices?range=${range}`),
            ]);
            setSummary(s); setSeries(ts.points); setProfile(hp); setDevices(dv); setError('');
        } catch (e) { setError(e.message); }
    }, [range]);

    useEffect(() => { const t = setTimeout(load, 0); return () => clearTimeout(t); }, [load]);

    const days = series.length ? series : [];
    const best = days.length ? days.reduce((a, b) => (b.kwh < a.kwh ? b : a)) : null;
    const worst = days.length ? days.reduce((a, b) => (b.kwh > a.kwh ? b : a)) : null;
    const peakHour = profile.length ? profile.reduce((a, b) => (b.avgKwh > a.avgKwh ? b : a)) : null;
    const topDevice = devices[0];
    const comparison = devices.filter((d) => d.kwh > 0 || d.prevKwh > 0).slice(0, 8).map((d) => ({ appliance: d.name, thisPeriod: d.kwh, lastPeriod: d.prevKwh }));
    const rangeLabel = RANGES.find((r) => r.key === range)?.label;

    const stats = summary ? [
        { label: 'Total Consumption', value: `${num(summary.totalKwh, 0)} kWh`, change: summary.change.kwhPct },
        { label: 'Total Cost', value: inr(summary.totalCost), change: summary.change.costPct },
        { label: 'Avg. Daily Cost', value: inr(summary.avgDailyCost), sub: `${num(summary.avgDailyKwh)} kWh/day` },
        { label: 'Efficiency Score', value: `${summary.efficiencyScore}/100`, sub: `${summary.peakSharePct}% used at peak rates` },
    ] : [];

    const insights = summary ? [
        { title: 'Most Efficient Period', value: best?.label || '—', description: best ? `${num(best.kwh)} kWh · ${inr(best.cost)}` : '', icon: TrendingDown },
        { title: 'Highest Usage Period', value: worst?.label || '—', description: worst ? `${num(worst.kwh)} kWh · ${inr(worst.cost)}` : '', icon: TrendingUp },
        { title: 'Busiest Hour', value: peakHour?.hour || '—', description: peakHour ? `${num(peakHour.avgKwh, 2)} kWh avg · ${peakHour.bandLabel} ₹${peakHour.rate}` : '', icon: Clock },
        { title: 'Biggest Consumer', value: topDevice?.name || '—', description: topDevice ? `${topDevice.sharePct}% of energy · ${inr(topDevice.cost)}` : '', icon: Award },
        { title: 'Monthly Projection', value: `${num(summary.month.projectedKwh, 0)} kWh`, description: `≈ ${inr(summary.month.projectedBill)} bill incl. charges & taxes`, icon: Calendar },
        { title: 'Average Tariff Paid', value: `₹${summary.avgRate}/kWh`, description: `Off-peak is ₹4.0 — shifting load lowers this`, icon: Zap },
    ] : [];

    return (
        <div className="energy-insights">
            <div className="page-header">
                <div>
                    <h1>Energy Insights</h1>
                    <p className="text-secondary">Consumption patterns from {num(summary?.totalKwh, 0)} kWh of metered history</p>
                </div>
                <div className="header-actions">
                    {RANGES.map((r) => (
                        <button key={r.key} className={`btn ${range === r.key ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setRange(r.key)}>
                            {r.label}
                        </button>
                    ))}
                    <a className="btn btn-primary" href={apiUrl(`/analytics/export.csv?range=${range}`)} download>
                        <Download size={18} />
                        Export CSV
                    </a>
                </div>
            </div>

            {error && <div className="card-glass" style={{ padding: 16, color: 'var(--danger)' }}>Could not load analytics: {error}</div>}

            <div className="stats-grid">
                {stats.map((stat) => (
                    <div key={stat.label} className="stat-card card-glass">
                        <p className="stat-label">{stat.label}</p>
                        <h2 className="stat-value">{stat.value}</h2>
                        <div className="stat-change">
                            {stat.change !== undefined ? (
                                <>
                                    {stat.change > 0 ? <TrendingUp size={16} className="text-danger" /> : <TrendingDown size={16} className="text-success" />}
                                    <span className={stat.change > 0 ? 'text-danger' : 'text-success'}>{pct(stat.change)} vs previous {rangeLabel?.toLowerCase()}</span>
                                </>
                            ) : (
                                <span className="text-secondary">{stat.sub}</span>
                            )}
                        </div>
                    </div>
                ))}
            </div>

            <div className="chart-card card-glass">
                <div className="chart-header">
                    <h3><BarChart3 size={18} style={{ verticalAlign: 'middle' }} /> Consumption & Cost — {rangeLabel}</h3>
                    <div className="chart-legend">
                        <span className="legend-item"><span className="legend-color" style={{ backgroundColor: 'hsl(142, 71%, 45%)' }}></span>Consumption (kWh)</span>
                        <span className="legend-item"><span className="legend-color" style={{ backgroundColor: 'hsl(210, 100%, 56%)' }}></span>Cost (₹)</span>
                    </div>
                </div>
                <ResponsiveContainer width="100%" height={350}>
                    <AreaChart data={series}>
                        <defs>
                            <linearGradient id="colorConsumption" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="5%" stopColor="hsl(142, 71%, 45%)" stopOpacity={0.3} />
                                <stop offset="95%" stopColor="hsl(142, 71%, 45%)" stopOpacity={0} />
                            </linearGradient>
                            <linearGradient id="colorCost" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="5%" stopColor="hsl(210, 100%, 56%)" stopOpacity={0.3} />
                                <stop offset="95%" stopColor="hsl(210, 100%, 56%)" stopOpacity={0} />
                            </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                        <XAxis dataKey="label" stroke="var(--text-tertiary)" minTickGap={20} />
                        <YAxis yAxisId="left" stroke="var(--text-tertiary)" />
                        <YAxis yAxisId="right" orientation="right" stroke="var(--text-tertiary)" />
                        <Tooltip contentStyle={tooltipStyle} />
                        <Area yAxisId="left" type="monotone" dataKey="kwh" stroke="hsl(142, 71%, 45%)" strokeWidth={2} fill="url(#colorConsumption)" name="Consumption (kWh)" />
                        <Area yAxisId="right" type="monotone" dataKey="cost" stroke="hsl(210, 100%, 56%)" strokeWidth={2} fill="url(#colorCost)" name="Cost (₹)" />
                    </AreaChart>
                </ResponsiveContainer>
            </div>

            <div className="charts-grid">
                <div className="chart-card card-glass">
                    <div className="chart-header">
                        <h3>Average Hourly Pattern vs Tariff</h3>
                        <span className="badge badge-info">{rangeLabel}</span>
                    </div>
                    <ResponsiveContainer width="100%" height={300}>
                        <ComposedChart data={profile}>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                            <XAxis dataKey="hour" stroke="var(--text-tertiary)" interval={2} />
                            <YAxis yAxisId="left" stroke="var(--text-tertiary)" />
                            <YAxis yAxisId="right" orientation="right" stroke="var(--text-tertiary)" domain={[0, 10]} />
                            <Tooltip contentStyle={tooltipStyle} />
                            <Bar yAxisId="left" dataKey="avgKwh" name="Avg kWh" radius={[4, 4, 0, 0]}>
                                {profile.map((p) => <Cell key={p.hour} fill={BAND_COLOR[p.band]} />)}
                            </Bar>
                            <Line yAxisId="right" type="stepAfter" dataKey="rate" name="Tariff ₹/kWh" stroke="hsl(210, 100%, 56%)" dot={false} strokeWidth={2} />
                        </ComposedChart>
                    </ResponsiveContainer>
                </div>

                <div className="chart-card card-glass">
                    <div className="chart-header">
                        <h3>Device Comparison (kWh)</h3>
                        <span className="badge badge-warning">vs previous {rangeLabel?.toLowerCase()}</span>
                    </div>
                    <ResponsiveContainer width="100%" height={300}>
                        <BarChart data={comparison}>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                            <XAxis dataKey="appliance" stroke="var(--text-tertiary)" tick={{ fontSize: 11 }} interval={0} angle={-20} textAnchor="end" height={60} />
                            <YAxis stroke="var(--text-tertiary)" />
                            <Tooltip contentStyle={tooltipStyle} />
                            <Legend />
                            <Bar dataKey="lastPeriod" fill="hsl(220, 26%, 40%)" name="Previous" />
                            <Bar dataKey="thisPeriod" fill="hsl(142, 71%, 45%)" name="Current" />
                        </BarChart>
                    </ResponsiveContainer>
                </div>
            </div>

            {blocks.length > 0 && (
                <div className="chart-card card-glass">
                    <div className="chart-header">
                        <h3>Consumption by Block & Floor</h3>
                        <span className="badge badge-info">{rangeLabel}</span>
                    </div>
                    <ResponsiveContainer width="100%" height={300}>
                        <BarChart data={blocks.flatMap((b) => b.floors.map((fl) => ({ name: `${b.block} · ${fl.floor === 0 ? 'G' : `F${fl.floor}`}`, kwh: fl.kwh, cost: fl.cost, block: b.block })))}>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                            <XAxis dataKey="name" stroke="var(--text-tertiary)" tick={{ fontSize: 11 }} />
                            <YAxis stroke="var(--text-tertiary)" />
                            <Tooltip contentStyle={tooltipStyle} formatter={(v, n) => (n === 'kWh' ? `${num(v, 0)} kWh` : inr(v))} />
                            <Bar dataKey="kwh" name="kWh" radius={[4, 4, 0, 0]}>
                                {blocks.flatMap((b, i) => b.floors.map((fl) => <Cell key={`${b.block}${fl.floor}`} fill={['hsl(142, 71%, 45%)', 'hsl(210, 100%, 56%)', 'hsl(271, 76%, 60%)', 'hsl(25, 95%, 53%)'][i % 4]} />))}
                            </Bar>
                        </BarChart>
                    </ResponsiveContainer>
                    <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginTop: 8, fontSize: 13 }}>
                        {blocks.map((b) => <span key={b.block} className="text-secondary"><b style={{ color: 'var(--text-primary)' }}>Block {b.block}</b> {num(b.kwh, 0)} kWh · {inr(b.cost)} · peak {b.peakSharePct}%</span>)}
                    </div>
                </div>
            )}

            <div className="insights-section">
                <h3>Key Insights</h3>
                <div className="insights-grid">
                    {insights.map((insight) => (
                        <div key={insight.title} className="insight-card card-glass">
                            <div className="insight-icon"><insight.icon size={24} /></div>
                            <div className="insight-content">
                                <p className="insight-label">{insight.title}</p>
                                <h3 className="insight-value">{insight.value}</h3>
                                <p className="insight-description text-secondary">{insight.description}</p>
                            </div>
                        </div>
                    ))}
                </div>
            </div>

            <div className="breakdown-section card-glass">
                <h3>Detailed Breakdown — {rangeLabel}</h3>
                <div className="breakdown-table">
                    <div className="table-header">
                        <span>Device</span>
                        <span>Energy / Cost</span>
                        <span>Peak share</span>
                        <span>Change</span>
                    </div>
                    {(showAll ? devices : devices.slice(0, 15)).map((d) => (
                        <div key={d.id} className="table-row">
                            <span className="appliance-name">{d.name}<br /><small className="text-secondary">{d.zone} · {num(d.hours)} h on</small></span>
                            <span className="value">{num(d.kwh)} kWh · {inr(d.cost)}</span>
                            <strong className="text-secondary">{d.peakSharePct}%</strong>
                            <span className={`change ${d.changePct > 0 ? 'text-danger' : 'text-success'}`}>{pct(d.changePct)}</span>
                        </div>
                    ))}
                </div>
                {devices.length > 15 && (
                    <button className="btn btn-secondary" style={{ marginTop: 12 }} onClick={() => setShowAll((v) => !v)}>
                        {showAll ? 'Show top 15' : `Show all ${devices.length} devices`}
                    </button>
                )}
            </div>
        </div>
    );
};

export default EnergyInsights;
