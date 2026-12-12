import { useState, useEffect, useCallback } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { api, apiUrl, inr, num } from '../api';
import {
    Receipt,
    DollarSign,
    TrendingDown,
    TrendingUp,
    Calendar,
    Download,
    CreditCard,
    AlertCircle,
    CheckCircle
} from 'lucide-react';
import {
    BarChart,
    Bar,
    LineChart,
    Line,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer,
    Legend
} from 'recharts';
import './Billing.css';

const UPI_ID = import.meta.env.VITE_UPI_ID || 'lokesh@oksbi';
const UPI_NAME = import.meta.env.VITE_UPI_NAME || 'EnergiSync';
const fmtDate = (d) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

const Billing = () => {
    const [showQR, setShowQR] = useState(false);
    const [data, setData] = useState(null);
    const [settings, setSettings] = useState(null);
    const [error, setError] = useState('');

    const load = useCallback(async () => {
        try {
            const [b, s] = await Promise.all([api('/analytics/billing?months=6'), api('/optimizer/settings')]);
            setData(b); setSettings(s); setError('');
        } catch (e) { setError(e.message); }
    }, []);
    useEffect(() => {
        const first = setTimeout(load, 0);
        const t = setInterval(load, 60000);
        return () => { clearTimeout(first); clearInterval(t); };
    }, [load]);

    const toggleAutopilot = async () => {
        try { setSettings(await api('/optimizer/settings', { method: 'PUT', body: { autoOptimize: !settings?.autoOptimize } })); } catch (e) { alert(e.message); }
    };

    const bills = data?.bills || [];
    const current = bills[bills.length - 1];
    const lastClosed = [...bills].reverse().find((b) => !b.isCurrent);
    const payable = lastClosed && lastClosed.status !== 'paid' ? lastClosed : null;

    const monthlyBills = bills.map((b) => ({ month: b.month, amount: b.isCurrent ? b.projected.total : b.total, units: b.isCurrent ? b.projected.units : b.units }));

    const proj = current?.projected || { total: 0, energy: 0, fixed: 0, meterRent: 0, duty: 0, gst: 0, units: 0 };
    const costBreakdownRaw = [
        { category: 'Energy Charges', amount: proj.energy },
        { category: 'Fixed Charges', amount: proj.fixed },
        { category: 'Electricity Duty', amount: proj.duty },
        { category: 'GST', amount: proj.gst },
        { category: 'Meter Rent', amount: proj.meterRent },
    ];
    const costBreakdown = costBreakdownRaw.map((c) => ({ ...c, amount: Math.round(c.amount), percentage: proj.total ? Math.round((c.amount / proj.total) * 100) : 0 }));
    const totalAmount = Math.round(proj.total);

    // Savings if peak-hour energy were moved to off-peak (projected for the month)
    const optimizedRatio = current && current.total ? current.optimizedTotal / current.total : 1;
    const projectedSavings = {
        current: totalAmount,
        optimized: Math.round(totalAmount * optimizedRatio),
        savings: Math.round(totalAmount * (1 - optimizedRatio)),
        percentage: Math.round((1 - optimizedRatio) * 100),
    };

    const currentBill = {
        month: current?.label || '…',
        amount: totalAmount,
        units: num(proj.units, 0),
        dueDate: current ? fmtDate(current.dueDate) : '',
        billNumber: current?.billNumber || '',
        soFar: current ? `${inr(current.total)} so far · ${num(current.units, 0)} kWh` : '',
    };

    const billHistory = [...bills].reverse().map((b) => ({
        month: b.label, billNumber: b.billNumber, units: num(b.isCurrent ? b.units : b.units, 0),
        amount: Math.round(b.total).toLocaleString('en-IN'), status: b.status, dueDate: fmtDate(b.dueDate),
    }));

    const payAmount = payable ? payable.total : 0;
    const UPI = `upi://pay?pa=${encodeURIComponent(UPI_ID)}&pn=${encodeURIComponent(UPI_NAME)}&am=${payAmount.toFixed(2)}&cu=INR&tn=${encodeURIComponent(payable?.billNumber || 'Electricity bill')}`;

    return (
        <>
            <div className="billing">
                {error && <div className="card-glass" style={{ padding: 16, color: 'var(--danger)' }}>Could not load billing: {error}</div>}
                <div className="page-header">
                    <div>
                        <h1>Billing & Payments</h1>
                        <p className="text-secondary">Manage your electricity bills and payment history</p>
                    </div>
                </div>

                {/* Current Bill Summary */}
                <div className="current-bill-section">
                    <div className="current-bill-card card-glass">
                        <div className="bill-header">
                            <div className="bill-icon">
                                <Receipt size={32} />
                            </div>
                            <div className="bill-info">
                                <h3>Current Bill</h3>
                                <p className="text-secondary">{currentBill.month} · {currentBill.soFar}</p>
                            </div>
                            <span className="badge badge-info">Running · projected</span>
                        </div>

                        <div className="bill-amount">
                            <span className="currency">₹</span>
                            <span className="amount">{currentBill.amount}</span>
                        </div>

                        <div className="bill-details">
                            <div className="detail-item">
                                <span className="detail-label">Projected Units</span>
                                <span className="detail-value">{currentBill.units} kWh</span>
                            </div>
                            <div className="detail-item">
                                <span className="detail-label">Due Date</span>
                                <span className="detail-value text-warning">{currentBill.dueDate}</span>
                            </div>
                            <div className="detail-item">
                                <span className="detail-label">Bill Number</span>
                                <span className="detail-value">{currentBill.billNumber}</span>
                            </div>
                        </div>

                        <div className="bill-actions">
                            <button className="btn btn-primary btn-lg" onClick={() => setShowQR(true)} disabled={!payable}>
                                <CreditCard size={20} />
                                {payable ? `Pay ${payable.month} bill (${inr(payable.total)})` : 'No dues'}
                            </button>
                            <a className="btn btn-secondary btn-lg" href={apiUrl('/analytics/export.csv?range=mtd')} download>
                                <Download size={20} />
                                Usage CSV
                            </a>
                        </div>
                    </div>

                    {/* Savings Projection */}
                    <div className="savings-card card-glass">
                        <div className="savings-header">
                            <TrendingDown size={28} />
                            <h3>Potential Savings</h3>
                        </div>
                        <div className="savings-comparison">
                            <div className="comparison-item current">
                                <span className="comparison-label">Projected Bill</span>
                                <span className="comparison-value">₹{projectedSavings.current}</span>
                            </div>
                            <div className="arrow-icon">→</div>
                            <div className="comparison-item optimized">
                                <span className="comparison-label">Peak load moved off-peak</span>
                                <span className="comparison-value text-success">₹{projectedSavings.optimized}</span>
                            </div>
                        </div>
                        <div className="savings-amount">
                            <div className="savings-badge">
                                <DollarSign size={24} />
                                <div>
                                    <h2>₹{projectedSavings.savings}</h2>
                                    <p className="text-secondary">Save {projectedSavings.percentage}% this month</p>
                                </div>
                            </div>
                        </div>
                        <button className={`btn ${settings?.autoOptimize ? 'btn-secondary' : 'btn-success'}`} onClick={toggleAutopilot} disabled={!settings}>
                            <CheckCircle size={18} />
                            {settings?.autoOptimize ? 'Autopilot ON — click to disable' : 'Enable Smart Optimization'}
                        </button>
                    </div>
                </div>

                {/* Billing Trends */}
                <div className="chart-section card-glass">
                    <div className="section-header">
                        <h3>Billing Trends</h3>
                        <div className="chart-legend">
                            <span className="legend-item">
                                <span className="legend-color" style={{ backgroundColor: 'hsl(142, 71%, 45%)' }}></span>
                                Amount (₹)
                            </span>
                            <span className="legend-item">
                                <span className="legend-color" style={{ backgroundColor: 'hsl(210, 100%, 56%)' }}></span>
                                Units (kWh)
                            </span>
                        </div>
                    </div>
                    <ResponsiveContainer width="100%" height={350}>
                        <LineChart data={monthlyBills}>
                            <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                            <XAxis dataKey="month" stroke="var(--text-tertiary)" />
                            <YAxis yAxisId="left" stroke="var(--text-tertiary)" />
                            <YAxis yAxisId="right" orientation="right" stroke="var(--text-tertiary)" />
                            <Tooltip
                                contentStyle={{
                                    backgroundColor: 'var(--bg-card)',
                                    border: '1px solid var(--border-color)',
                                    borderRadius: 'var(--radius-md)'
                                }}
                            />
                            <Legend />
                            <Line
                                yAxisId="left"
                                type="monotone"
                                dataKey="amount"
                                stroke="hsl(142, 71%, 45%)"
                                strokeWidth={3}
                                dot={{ fill: 'hsl(142, 71%, 45%)', r: 5 }}
                                name="Amount (₹)"
                            />
                            <Line
                                yAxisId="right"
                                type="monotone"
                                dataKey="units"
                                stroke="hsl(210, 100%, 56%)"
                                strokeWidth={3}
                                dot={{ fill: 'hsl(210, 100%, 56%)', r: 5 }}
                                name="Units (kWh)"
                            />
                        </LineChart>
                    </ResponsiveContainer>
                </div>

                {/* Cost Breakdown */}
                <div className="breakdown-section">
                    <div className="breakdown-chart card-glass">
                        <h3>Cost Breakdown (projected)</h3>
                        <ResponsiveContainer width="100%" height={300}>
                            <BarChart data={costBreakdown} layout="vertical">
                                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                                <XAxis type="number" stroke="var(--text-tertiary)" />
                                <YAxis dataKey="category" type="category" stroke="var(--text-tertiary)" width={120} />
                                <Tooltip
                                    contentStyle={{
                                        backgroundColor: 'var(--bg-card)',
                                        border: '1px solid var(--border-color)',
                                        borderRadius: 'var(--radius-md)'
                                    }}
                                />
                                <Bar dataKey="amount" fill="hsl(142, 71%, 45%)" radius={[0, 8, 8, 0]} />
                            </BarChart>
                        </ResponsiveContainer>
                    </div>

                    <div className="breakdown-details card-glass">
                        <h3>Detailed Breakdown</h3>
                        <div className="breakdown-list">
                            {costBreakdown.map((item, index) => (
                                <div key={index} className="breakdown-item">
                                    <div className="breakdown-info">
                                        <span className="breakdown-label">{item.category}</span>
                                        <span className="breakdown-percentage text-secondary">{item.percentage}%</span>
                                    </div>
                                    <div className="breakdown-bar">
                                        <div
                                            className="breakdown-fill"
                                            style={{ width: `${item.percentage}%` }}
                                        ></div>
                                    </div>
                                    <span className="breakdown-amount">₹{item.amount}</span>
                                </div>
                            ))}
                            <div className="breakdown-total">
                                <span>Total Amount</span>
                                <span className="total-amount">₹{totalAmount}</span>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Bill History */}
                <div className="history-section card-glass">
                    <div className="section-header">
                        <h3>Payment History</h3>
                        <a className="btn btn-secondary" href={apiUrl('/analytics/export.csv?range=180d&interval=month')} download>
                            <Download size={18} />
                            Export All
                        </a>
                    </div>
                    <div className="history-table">
                        <div className="table-header">
                            <span>Month</span>
                            <span>Bill Number</span>
                            <span>Units</span>
                            <span>Amount</span>
                            <span>Status</span>
                            <span>Actions</span>
                        </div>
                        {billHistory.map((bill, index) => (
                            <div key={index} className="table-row">
                                <div className="table-cell">
                                    <span className="cell-label">Month</span>
                                    <span className="cell-value">{bill.month}</span>
                                </div>
                                <div className="table-cell">
                                    <span className="cell-label">Bill Number</span>
                                    <span className="cell-value text-secondary">{bill.billNumber}</span>
                                </div>
                                <div className="table-cell">
                                    <span className="cell-label">Units</span>
                                    <span className="cell-value">{bill.units} kWh</span>
                                </div>
                                <div className="table-cell">
                                    <span className="cell-label">Amount</span>
                                    <span className="cell-value">₹{bill.amount}</span>
                                </div>
                                <div className="table-cell">
                                    <span className="cell-label">Status</span>
                                    <span className={`badge badge-${bill.status === 'paid' ? 'success' : bill.status === 'running' ? 'info' : 'warning'}`}>
                                        {bill.status === 'paid' ? (
                                            <>
                                                <CheckCircle size={12} />
                                                Paid
                                            </>
                                        ) : (
                                            <>
                                                <AlertCircle size={12} />
                                                {bill.status === 'running' ? 'In progress' : `Due ${bill.dueDate}`}
                                            </>
                                        )}
                                    </span>
                                </div>
                                <div className="table-cell actions">
                                    <a className="btn btn-sm btn-ghost" href={apiUrl('/analytics/export.csv?range=30d')} download>
                                        <Download size={16} />
                                        CSV
                                    </a>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            </div>

            {/* ── QR Payment Modal ── */}
            {showQR && (
                <div className="qr-modal-overlay" onClick={() => setShowQR(false)}>
                    <div className="qr-modal card-glass" onClick={e => e.stopPropagation()}>
                        {/* Header */}
                        <div className="qr-modal-header">
                            <div className="qr-modal-title">
                                <CreditCard size={22} />
                                <span>Scan &amp; Pay via UPI</span>
                            </div>
                            <button className="qr-close-btn" onClick={() => setShowQR(false)}>✕</button>
                        </div>

                        {/* Amount badge */}
                        <div className="qr-amount-badge">
                            <span className="qr-amount-label">Total Due</span>
                            <span className="qr-amount-value">₹{payAmount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</span>
                        </div>

                        {/* QR Code — generated via free QR API, no extra package needed */}
                        <div className="qr-code-wrapper">
                            <QRCodeSVG value={UPI} size={220} level="H" includeMargin bgColor="#ffffff" fgColor="#000000" />
                        </div>

                        {/* UPI ID */}
                        <p className="qr-upi-id">UPI ID: <strong>{UPI_ID}</strong></p>

                        {/* Steps */}
                        <ol className="qr-steps">
                            <li>Open any UPI app (GPay, PhonePe, Paytm…)</li>
                            <li>Tap <strong>Scan QR</strong> and point your camera</li>
                            <li>Confirm the amount and pay</li>
                        </ol>

                        <button className="btn btn-secondary qr-cancel-btn" onClick={() => setShowQR(false)}>
                            Cancel
                        </button>
                    </div>
                </div>
            )}
        </>
    );
};

export default Billing;
