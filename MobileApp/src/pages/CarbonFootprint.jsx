import { useContext } from 'react';
import { EnergyContext } from '../context/EnergyContext';
import {
    Leaf,
    TrendingDown,
    TreePine,
    Car,
    Home,
    Award,
    Target
} from 'lucide-react';
import {
    AreaChart,
    Area,
    PieChart,
    Pie,
    Cell,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer,
    RadarChart,
    PolarGrid,
    PolarAngleAxis,
    PolarRadiusAxis,
    Radar
} from 'recharts';
import './CarbonFootprint.css';

const CarbonFootprint = () => {
    const { carbonData } = useContext(EnergyContext);
    const c = carbonData || {};

    // Month-to-date and projected emissions (kg CO2) from the metered time-series
    const currentEmissions = Math.round(c.projectedEmissions || c.totalEmissions || 0);
    const targetEmissions = c.targetKg || 400;
    const progress = currentEmissions ? Math.min(100, Math.round((targetEmissions / currentEmissions) * 100)) : 100;

    // Trend: emissions per month vs target; "saved" = reduction vs 6-month baseline
    const monthlyEmissionsData = (c.trend || []).map((t) => ({
        month: t.partial ? `${t.month}*` : t.month,
        emissions: t.emissions,
        saved: Math.max(0, Math.round(((c.baselineEmissions || 0) - t.emissions) * 10) / 10),
    }));

    const emissionsBySource = c.byDevice?.length ? c.byDevice : [{ name: 'No data yet', value: 1, color: 'hsl(0,0%,30%)' }];
    const sourceTotal = emissionsBySource.reduce((s, d) => s + (d.value || 0), 0);

    const efficiency = c.efficiencyScore ?? 0;
    const environmentalImpact = [
        { category: 'Energy Efficiency', value: efficiency },
        { category: 'Off-Peak Usage', value: Math.min(100, Math.round((c.offPeakSharePct || 0) * 2)) },
        { category: 'Peak Avoidance', value: Math.max(0, Math.round(100 - (c.peakSharePct || 0))) },
        { category: 'Automation', value: Math.min(100, Math.round((c.co2AvoidedByAutomation || 0) * 5)) },
        { category: 'Below Target', value: progress },
    ];

    const achievements = [
        { title: 'Carbon Warrior', description: `Stay under ${targetEmissions} kg CO₂ this month`, icon: Award, earned: currentEmissions <= targetEmissions, color: 'hsl(142, 71%, 45%)' },
        { title: 'Tree Planter', description: `Savings equal to ${c.treesEquivalent || 0} tree-months of absorption`, icon: TreePine, earned: (c.treesEquivalent || 0) >= 1, color: 'hsl(142, 71%, 45%)' },
        { title: 'Off-Peak Hero', description: 'Use 30%+ of energy off-peak', icon: Leaf, earned: (c.offPeakSharePct || 0) >= 30, color: 'hsl(142, 71%, 45%)' },
        { title: 'Automation Ally', description: 'Let EnergiSync avoid CO₂ automatically', icon: Car, earned: (c.co2AvoidedByAutomation || 0) > 0, color: 'hsl(142, 71%, 45%)' },
    ].map((a) => ({ ...a, color: a.earned ? a.color : 'hsl(220, 26%, 28%)' }));

    const stats = [
        { label: 'CO₂ Saved', value: `${Number(c.co2Saved || 0).toFixed(1)} kg`, description: 'This month vs 6-month baseline', icon: Leaf, color: 'var(--success)' },
        { label: 'Trees Equivalent', value: Number(c.treesEquivalent || 0).toFixed(1), description: 'Tree-months of CO₂ absorption', icon: TreePine, color: 'var(--primary-green)' },
        { label: 'Car Travel Equivalent', value: `${Number(c.carKmEquivalent || 0).toLocaleString('en-IN')} km`, description: 'Emissions so far this month', icon: Car, color: 'var(--secondary-blue)' },
        { label: 'Emissions (MTD)', value: `${Math.round(c.totalEmissions || 0)} kg`, description: `Projected ${currentEmissions} kg · ${c.emissionFactor || 0.71} kg/kWh grid`, icon: Home, color: 'var(--accent-orange)' },
    ];

    return (
        <div className="carbon-footprint">
            <div className="page-header">
                <div>
                    <h1>Carbon Footprint</h1>
                    <p className="text-secondary">Track your environmental impact and sustainability goals</p>
                </div>
            </div>

            {/* Impact Stats */}
            <div className="impact-stats">
                {stats.map((stat, index) => (
                    <div key={index} className="impact-card card-glass">
                        <div className="impact-icon" style={{ color: stat.color }}>
                            <stat.icon size={28} />
                        </div>
                        <div className="impact-content">
                            <h2 className="impact-value">{stat.value}</h2>
                            <p className="impact-label">{stat.label}</p>
                            <p className="impact-description text-secondary">{stat.description}</p>
                        </div>
                    </div>
                ))}
            </div>

            {/* Main Dashboard */}
            <div className="carbon-dashboard">
                {/* Emissions Trend */}
                <div className="dashboard-card card-glass large">
                    <div className="card-header">
                        <h3>Carbon Emissions Trend</h3>
                        <div className="trend-badge">
                            <TrendingDown size={16} />
                            <span className="text-success">-25% reduction</span>
                        </div>
                    </div>
                    <ResponsiveContainer width="100%" height={300}>
                        <AreaChart data={monthlyEmissionsData}>
                            <defs>
                                <linearGradient id="colorEmissions" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="5%" stopColor="hsl(0, 84%, 60%)" stopOpacity={0.3} />
                                    <stop offset="95%" stopColor="hsl(0, 84%, 60%)" stopOpacity={0} />
                                </linearGradient>
                                <linearGradient id="colorSaved" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="5%" stopColor="hsl(142, 71%, 45%)" stopOpacity={0.3} />
                                    <stop offset="95%" stopColor="hsl(142, 71%, 45%)" stopOpacity={0} />
                                </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                            <XAxis dataKey="month" stroke="var(--text-tertiary)" />
                            <YAxis stroke="var(--text-tertiary)" label={{ value: 'kg CO₂', angle: -90, position: 'insideLeft' }} />
                            <Tooltip
                                contentStyle={{
                                    backgroundColor: 'var(--bg-card)',
                                    border: '1px solid var(--border-color)',
                                    borderRadius: 'var(--radius-md)'
                                }}
                            />
                            <Area
                                type="monotone"
                                dataKey="emissions"
                                stroke="hsl(0, 84%, 60%)"
                                strokeWidth={2}
                                fill="url(#colorEmissions)"
                                name="Emissions (kg)"
                            />
                            <Area
                                type="monotone"
                                dataKey="saved"
                                stroke="hsl(142, 71%, 45%)"
                                strokeWidth={2}
                                fill="url(#colorSaved)"
                                name="Saved (kg)"
                            />
                        </AreaChart>
                    </ResponsiveContainer>
                </div>

                {/* Emissions by Source */}
                <div className="dashboard-card card-glass">
                    <div className="card-header">
                        <h3>Emissions by Source</h3>
                    </div>
                    <ResponsiveContainer width="100%" height={300}>
                        <PieChart>
                            <Pie
                                data={emissionsBySource}
                                cx="50%"
                                cy="50%"
                                innerRadius={60}
                                outerRadius={100}
                                paddingAngle={5}
                                dataKey="value"
                            >
                                {emissionsBySource.map((entry, index) => (
                                    <Cell key={`cell-${index}`} fill={entry.color} />
                                ))}
                            </Pie>
                            <Tooltip
                                contentStyle={{
                                    backgroundColor: 'var(--bg-card)',
                                    border: '1px solid var(--border-color)',
                                    borderRadius: 'var(--radius-md)'
                                }}
                            />
                        </PieChart>
                    </ResponsiveContainer>
                    <div className="pie-legend">
                        {emissionsBySource.map((item, index) => (
                            <div key={index} className="legend-item">
                                <div className="legend-color" style={{ backgroundColor: item.color }}></div>
                                <span className="legend-label">{item.name}</span>
                                <span className="legend-value">{sourceTotal ? ((item.value / sourceTotal) * 100).toFixed(1) : 0}%</span>
                            </div>
                        ))}
                    </div>
                </div>

                {/* Environmental Score */}
                <div className="dashboard-card card-glass">
                    <div className="card-header">
                        <h3>Environmental Impact Score</h3>
                        <span className="badge badge-success">Good</span>
                    </div>
                    <ResponsiveContainer width="100%" height={300}>
                        <RadarChart data={environmentalImpact}>
                            <PolarGrid stroke="rgba(255,255,255,0.1)" />
                            <PolarAngleAxis dataKey="category" stroke="var(--text-tertiary)" />
                            <PolarRadiusAxis stroke="var(--text-tertiary)" />
                            <Radar
                                name="Score"
                                dataKey="value"
                                stroke="hsl(142, 71%, 45%)"
                                fill="hsl(142, 71%, 45%)"
                                fillOpacity={0.3}
                                strokeWidth={2}
                            />
                            <Tooltip
                                contentStyle={{
                                    backgroundColor: 'var(--bg-card)',
                                    border: '1px solid var(--border-color)',
                                    borderRadius: 'var(--radius-md)'
                                }}
                            />
                        </RadarChart>
                    </ResponsiveContainer>
                </div>
            </div>

            {/* Target Progress */}
            <div className="target-section card-glass">
                <div className="target-header">
                    <div className="target-icon">
                        <Target size={32} />
                    </div>
                    <div>
                        <h3>Monthly Reduction Target</h3>
                        <p className="text-secondary">Goal: stay under {targetEmissions} kg CO₂ per month (projected for this month)</p>
                    </div>
                </div>
                <div className="target-progress">
                    <div className="progress-bar">
                        <div className="progress-fill" style={{ width: `${progress}%` }}></div>
                    </div>
                    <div className="progress-labels">
                        <span>Current: {currentEmissions} kg</span>
                        <span className="text-success">{progress}% to goal</span>
                        <span>Target: {targetEmissions} kg</span>
                    </div>
                </div>
            </div>

            {/* Achievements */}
            <div className="achievements-section">
                <h3>Environmental Achievements</h3>
                <div className="achievements-grid">
                    {achievements.map((achievement, index) => (
                        <div key={index} className={`achievement-card card-glass ${achievement.earned ? 'earned' : 'locked'}`}>
                            <div className="achievement-icon" style={{ color: achievement.color }}>
                                <achievement.icon size={32} />
                            </div>
                            <div className="achievement-content">
                                <h4>{achievement.title}</h4>
                                <p className="text-secondary">{achievement.description}</p>
                            </div>
                            {achievement.earned && (
                                <div className="achievement-badge">
                                    <Award size={20} />
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            </div>

            {/* Tips */}
            <div className="tips-section card-glass">
                <h3>Eco-Friendly Tips</h3>
                <div className="tips-list">
                    <div className="tip-item">
                        <Leaf size={20} />
                        <p>Use equipment during off-peak hours to reduce strain on the grid and lower emissions</p>
                    </div>
                    <div className="tip-item">
                        <TrendingDown size={20} />
                        <p>Raising the AC setpoint by 2°C saves about 12% of cooling energy</p>
                    </div>
                    <div className="tip-item">
                        <TreePine size={20} />
                        <p>Your savings this month equal {c.treesEquivalent || 0} tree-months of CO₂ absorption.</p>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default CarbonFootprint;
