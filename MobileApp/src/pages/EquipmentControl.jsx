import { useState, useContext, useEffect, useMemo, useRef, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { EnergyContext } from '../context/EnergyContext';
import {
    Snowflake, Lightbulb, Fan, Monitor, Presentation, FlaskConical, Coffee, Plug, Building2, Search, LayoutGrid, List,
    Grid3x3, X, Power, AlertTriangle, ShieldCheck, Zap, Plus, Layers, DoorOpen, Gauge, IndianRupee, Thermometer,
} from 'lucide-react';
import { api } from '../api';
import './Campus.css';

const CATEGORIES = [
    { key: 'hvac', label: 'AC', icon: Snowflake },
    { key: 'lighting', label: 'Lights', icon: Lightbulb },
    { key: 'fans', label: 'Fans', icon: Fan },
    { key: 'it', label: 'IT', icon: Monitor },
    { key: 'av', label: 'AV', icon: Presentation },
    { key: 'lab', label: 'Lab', icon: FlaskConical },
    { key: 'kitchen', label: 'Kitchen', icon: Coffee },
    { key: 'infra', label: 'Utilities', icon: Plug },
];
const CAT = Object.fromEntries(CATEGORIES.map((c) => [c.key, c]));
const categoryOf = (d) => d.category || ({ Cooling: 'hvac', Lighting: 'lighting', Ventilation: 'fans', Compute: 'it' }[d.type]) || 'infra';
const floorLabel = (f) => (f === 0 || f === null || f === undefined ? 'Ground' : `Floor ${f}`);
const kw = (w) => (w / 1000).toFixed(w >= 10000 ? 1 : 2);
const SCHEDULED_SPACES = ['classroom', 'faculty', 'computerLab', 'engineeringLab', 'seminar', 'conference', 'office', 'auditorium'];
const isAfterHours = () => { const d = new Date(); return d.getDay() === 0 || d.getHours() < 8 || d.getHours() >= 19; };
const PAGE = 30;

const DeviceIcon = ({ d, size = 16 }) => { const C = CAT[categoryOf(d)]?.icon || Zap; return <C size={size} />; };

/** One device row with toggle + debounced level control. */
const DeviceRow = ({ d, onToggle, onValue, selectable, selected, onSelect, showRoom }) => {
    const [draft, setDraft] = useState(null);
    const timer = useRef(null);
    const value = draft ?? d.value;
    const change = (v) => {
        setDraft(v);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => { onValue(d.id, v); setDraft(null); }, 400);
    };
    return (
        <div className={`cd-row ${d.status ? 'on' : ''}`}>
            {selectable && <input type="checkbox" checked={selected} onChange={() => onSelect(d.id)} aria-label={`Select ${d.name}`} />}
            <div className={`cd-row-icon cat-${categoryOf(d)}`}><DeviceIcon d={d} /></div>
            <div className="cd-row-main">
                <div className="cd-row-name">{d.name.split(' · ').pop()}{d.essential && <ShieldCheck size={12} className="cd-essential" title="Essential" />}</div>
                <div className="cd-row-sub">{showRoom ? `${d.zone} · ` : ''}{d.power >= 1000 ? `${(d.power / 1000).toFixed(1)} kW` : `${d.power} W`} rated</div>
            </div>
            {d.maxScale !== null && d.maxScale !== undefined && (
                <div className="cd-level">
                    <input type="range" min={d.minScale ?? 0} max={d.maxScale} value={value ?? 0} disabled={!d.status} onChange={(e) => change(parseInt(e.target.value, 10))} aria-label={`${d.name} level`} />
                    <span>{value}{d.unit === 'Level' ? ' lvl' : d.unit}</span>
                </div>
            )}
            <div className="cd-draw">{d.status ? `${kw(d.currentWatts ?? d.power)} kW` : 'Off'}</div>
            <button className={`cd-toggle ${d.status ? 'on' : ''}`} onClick={() => onToggle(d)} aria-label={`Turn ${d.status ? 'off' : 'on'} ${d.name}`}><span /></button>
        </div>
    );
};

const EquipmentControl = () => {
    const { equipmentList, updateDevice, refresh, load, addEquipment } = useContext(EnergyContext);
    const [params, setParams] = useSearchParams();
    const [overview, setOverview] = useState(null);
    const [roomOpen, setRoomOpen] = useState(null);
    const [selected, setSelected] = useState(new Set());
    const [page, setPage] = useState(0);
    const [busy, setBusy] = useState(false);
    const [toast, setToast] = useState('');
    const [showAdd, setShowAdd] = useState(false);

    const f = {
        block: params.get('block') || '', floor: params.get('floor') ?? '', cat: params.get('cat') || '', status: params.get('status') || '',
        q: params.get('q') || '', quick: params.get('quick') || '', view: params.get('view') || 'rooms', sort: params.get('sort') || 'power',
    };
    const setF = (patch) => {
        const next = new URLSearchParams(params);
        Object.entries(patch).forEach(([k, v]) => (v === '' || v === null || v === undefined ? next.delete(k) : next.set(k, v)));
        if ('block' in patch) next.delete('floor');
        setParams(next, { replace: true });
        setPage(0);
        setSelected(new Set());
    };

    const loadOverview = useCallback(async () => { try { setOverview(await api('/campus/overview')); } catch (e) { console.error(e); } }, []);
    useEffect(() => {
        const first = setTimeout(loadOverview, 0);
        const t = setInterval(loadOverview, 15000);
        return () => { clearTimeout(first); clearInterval(t); };
    }, [loadOverview]);

    const flash = (msg) => { setToast(msg); setTimeout(() => setToast(''), 4000); };
    const afterHours = isAfterHours();

    // ── Filtering ──────────────────────────────────────────────────────────
    const filtered = useMemo(() => {
        const q = f.q.toLowerCase();
        let list = equipmentList.filter((d) => {
            if (f.block && d.block !== f.block) return false;
            if (f.floor !== '' && String(d.floor ?? 0) !== f.floor) return false;
            if (f.cat && categoryOf(d) !== f.cat) return false;
            if (f.status === 'on' && !d.status) return false;
            if (f.status === 'off' && d.status) return false;
            if (q && !`${d.name} ${d.zone} ${d.room}`.toLowerCase().includes(q)) return false;
            if (f.quick === 'waste' && !(d.status && !d.essential && afterHours && SCHEDULED_SPACES.includes(d.roomType))) return false;
            if (f.quick === 'heavy' && !(d.status && (d.currentWatts ?? d.power) >= 1000)) return false;
            if (f.quick === 'essential' && !d.essential) return false;
            return true;
        });
        const by = {
            power: (a, b) => (b.currentWatts ?? 0) - (a.currentWatts ?? 0) || b.power - a.power,
            name: (a, b) => a.name.localeCompare(b.name),
            room: (a, b) => (a.room || '').localeCompare(b.room || '') || a.name.localeCompare(b.name),
        }[f.sort] || (() => 0);
        list = [...list].sort(by);
        return list;
    }, [equipmentList, f.block, f.floor, f.cat, f.status, f.q, f.quick, f.sort, afterHours]);

    const stats = useMemo(() => {
        const on = filtered.filter((d) => d.status);
        return { total: filtered.length, on: on.length, watts: on.reduce((s, d) => s + (d.currentWatts ?? d.power), 0), hvac: filtered.some((d) => categoryOf(d) === 'hvac' && !d.essential) };
    }, [filtered]);

    const wasteCount = useMemo(() => equipmentList.filter((d) => d.status && !d.essential && afterHours && SCHEDULED_SPACES.includes(d.roomType)).length, [equipmentList, afterHours]);

    // Group filtered devices: block → floor → room
    const tree = useMemo(() => {
        const blocks = new Map();
        for (const d of filtered) {
            const b = blocks.get(d.block || 'Other') || { block: d.block || 'Other', name: d.blockName || d.block, floors: new Map() };
            const fl = b.floors.get(d.floor ?? 0) || { floor: d.floor ?? 0, rooms: new Map() };
            const r = fl.rooms.get(d.room || d.zone) || { room: d.room || d.zone, label: (d.zone || '').split(' · ').pop(), roomType: d.roomType, devices: [] };
            r.devices.push(d);
            fl.rooms.set(r.room, r); b.floors.set(fl.floor, fl); blocks.set(b.block, b);
        }
        return [...blocks.values()].sort((a, b) => a.block.localeCompare(b.block)).map((b) => ({
            ...b, floors: [...b.floors.values()].sort((x, y) => x.floor - y.floor).map((fl) => ({ ...fl, rooms: [...fl.rooms.values()].sort((x, y) => x.room.localeCompare(y.room)) })),
        }));
    }, [filtered]);

    const floorsForBlock = useMemo(() => [...new Set(equipmentList.filter((d) => !f.block || d.block === f.block).map((d) => d.floor ?? 0))].sort((a, b) => a - b), [equipmentList, f.block]);
    const roomKwhToday = useMemo(() => {
        const m = new Map();
        overview?.blocks.forEach((b) => b.floors.forEach((fl) => fl.rooms.forEach((r) => m.set(r.room, r.kwhToday))));
        return m;
    }, [overview]);

    // ── Actions ───────────────────────────────────────────────────────────
    const toggle = (d) => updateDevice(d.id, { status: !d.status }).catch((e) => flash(e.message));
    const setValue = (id, v) => updateDevice(id, { value: v }).catch((e) => flash(e.message));

    const bulk = async (action, ids, value, label) => {
        if (!ids.length) return;
        if (ids.length > 15 && !window.confirm(`${action === 'SET' ? `Set ${value}°C on` : `Turn ${action}`} ${ids.length} devices?`)) return;
        setBusy(true);
        try {
            const r = await api('/campus/bulk', { method: 'POST', body: { ids, action, value, label } });
            flash(`${r.changed} device(s) ${action === 'SET' ? `set to ${value}` : `turned ${action}`}${r.skippedEssential ? ` · ${r.skippedEssential} essential kept running` : ''} · campus load ${r.totalKw} kW`);
            await Promise.all([refresh(), loadOverview()]);
        } catch (e) { flash(e.message); }
        setBusy(false);
    };
    const idsOf = (list) => list.map((d) => d.id);
    const targetIds = selected.size ? [...selected] : idsOf(filtered);
    const toggleSelect = (id) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

    const room = roomOpen ? equipmentList.filter((d) => (d.room || d.zone) === roomOpen) : [];
    const pageItems = filtered.slice(page * PAGE, page * PAGE + PAGE);
    const pages = Math.ceil(filtered.length / PAGE);
    const loadPct = Math.min(100, load?.utilisationPct || 0);
    const activeFilters = ['block', 'floor', 'cat', 'status', 'q', 'quick'].filter((k) => f[k] !== '').length;

    return (
        <div className="campus">
            <div className="campus-head">
                <div>
                    <h1>Campus Devices</h1>
                    <p className="text-secondary">{equipmentList.length} devices · {overview?.totals.rooms ?? '…'} rooms · {overview?.blocks.length ?? '…'} blocks</p>
                </div>
                <button className="btn btn-primary" onClick={() => setShowAdd(true)}><Plus size={18} /> Add device</button>
            </div>

            {/* KPIs */}
            <div className="campus-kpis">
                <div className="kpi"><Power size={18} /><div><span>Devices on</span><strong>{equipmentList.filter((d) => d.status).length}<small>/{equipmentList.length}</small></strong></div></div>
                <div className={`kpi ${load?.overloaded ? 'danger' : ''}`}><Gauge size={18} /><div><span>Live load</span><strong>{load?.kw ?? '—'}<small> kW / {load?.limitKw ?? '∞'}</small></strong>
                    <div className="kpi-bar"><div style={{ width: `${loadPct}%` }} /></div></div></div>
                <div className="kpi"><Zap size={18} /><div><span>Energy today</span><strong>{overview ? Math.round(overview.totals.kwhToday).toLocaleString('en-IN') : '—'}<small> kWh</small></strong></div></div>
                <div className="kpi"><IndianRupee size={18} /><div><span>Cost today</span><strong>{overview ? `₹${Math.round(overview.totals.costToday).toLocaleString('en-IN')}` : '—'}</strong></div></div>
                <div className="kpi"><DoorOpen size={18} /><div><span>Active rooms</span><strong>{overview?.totals.activeRooms ?? '—'}<small>/{overview?.totals.rooms ?? ''}</small></strong></div></div>
                <button className={`kpi kpi-btn ${wasteCount ? 'warn' : ''}`} onClick={() => setF({ quick: f.quick === 'waste' ? '' : 'waste' })} disabled={!afterHours}>
                    <AlertTriangle size={18} /><div><span>After-hours waste</span><strong>{afterHours ? wasteCount : '—'}<small>{afterHours ? ' devices' : ' (class hours)'}</small></strong></div>
                </button>
            </div>

            {/* Blocks */}
            <div className="campus-blocks">
                <button className={`block-card ${!f.block ? 'active' : ''}`} onClick={() => setF({ block: '' })}>
                    <div className="block-top"><Building2 size={18} /><strong>All campus</strong></div>
                    <div className="block-meta">{overview?.totals.on ?? 0} on · {overview?.totals.liveKw ?? 0} kW</div>
                </button>
                {overview?.blocks.map((b) => {
                    const share = overview.totals.liveKw ? (b.liveKw / overview.totals.liveKw) * 100 : 0;
                    return (
                        <button key={b.block} className={`block-card ${f.block === b.block ? 'active' : ''}`} onClick={() => setF({ block: f.block === b.block ? '' : b.block })}>
                            <div className="block-top"><span className="block-badge">{b.block}</span><strong>{b.name}</strong></div>
                            <div className="block-meta">{b.on}/{b.devices} on · <b>{b.liveKw} kW</b> · {Math.round(b.kwhToday)} kWh today</div>
                            <div className="block-bar"><div style={{ width: `${share}%` }} /></div>
                            <div className="block-foot">{b.floors.length} floor(s){b.afterHoursOn ? <span className="warn-pill"><AlertTriangle size={11} /> {b.afterHoursOn} after hours</span> : null}</div>
                        </button>
                    );
                })}
            </div>

            {/* Filters */}
            <div className="campus-filters card-glass">
                <div className="cf-row">
                    <div className="cf-search"><Search size={16} /><input placeholder="Search device, room (e.g. A-201, projector)…" value={f.q} onChange={(e) => setF({ q: e.target.value })} /></div>
                    <div className="cf-seg">
                        {[['', 'All'], ['on', 'On'], ['off', 'Off']].map(([k, l]) => <button key={k} className={f.status === k ? 'active' : ''} onClick={() => setF({ status: k })}>{l}</button>)}
                    </div>
                    <select value={f.sort} onChange={(e) => setF({ sort: e.target.value })} aria-label="Sort">
                        <option value="power">Sort: live power</option><option value="room">Sort: room</option><option value="name">Sort: name</option>
                    </select>
                    <div className="cf-seg views">
                        <button className={f.view === 'rooms' ? 'active' : ''} onClick={() => setF({ view: 'rooms' })} title="Rooms"><LayoutGrid size={15} /> Rooms</button>
                        <button className={f.view === 'list' ? 'active' : ''} onClick={() => setF({ view: 'list' })} title="List"><List size={15} /> List</button>
                        <button className={f.view === 'heatmap' ? 'active' : ''} onClick={() => setF({ view: 'heatmap' })} title="Heatmap"><Grid3x3 size={15} /> Heatmap</button>
                    </div>
                </div>
                <div className="cf-row chips">
                    <span className="cf-label"><Layers size={14} /> Floor</span>
                    <button className={`chip ${f.floor === '' ? 'active' : ''}`} onClick={() => setF({ floor: '' })}>All</button>
                    {floorsForBlock.map((fl) => <button key={fl} className={`chip ${f.floor === String(fl) ? 'active' : ''}`} onClick={() => setF({ floor: f.floor === String(fl) ? '' : String(fl) })}>{floorLabel(fl)}</button>)}
                    <span className="cf-sep" />
                    {CATEGORIES.map((c) => (
                        <button key={c.key} className={`chip cat-${c.key} ${f.cat === c.key ? 'active' : ''}`} onClick={() => setF({ cat: f.cat === c.key ? '' : c.key })}><c.icon size={13} /> {c.label}</button>
                    ))}
                    <span className="cf-sep" />
                    <button className={`chip ${f.quick === 'heavy' ? 'active' : ''}`} onClick={() => setF({ quick: f.quick === 'heavy' ? '' : 'heavy' })}><Zap size={13} /> Heavy (≥1 kW)</button>
                    <button className={`chip ${f.quick === 'essential' ? 'active' : ''}`} onClick={() => setF({ quick: f.quick === 'essential' ? '' : 'essential' })}><ShieldCheck size={13} /> Essential</button>
                    {activeFilters > 0 && <button className="chip clear" onClick={() => setParams(new URLSearchParams(f.view !== 'rooms' ? { view: f.view } : {}), { replace: true })}><X size={13} /> Clear ({activeFilters})</button>}
                </div>
            </div>

            {/* Bulk bar */}
            <div className="campus-bulk">
                <span><b>{selected.size || stats.total}</b> {selected.size ? 'selected' : 'devices match'} · {stats.on} on · {kw(stats.watts)} kW</span>
                <div className="bulk-actions">
                    <button className="btn btn-secondary btn-sm" disabled={busy || !targetIds.length} onClick={() => bulk('OFF', targetIds, undefined, 'Campus filter')}><Power size={14} /> Turn off</button>
                    <button className="btn btn-secondary btn-sm" disabled={busy || !targetIds.length} onClick={() => bulk('ON', targetIds, undefined, 'Campus filter')}><Zap size={14} /> Turn on</button>
                    {stats.hvac && <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => bulk('SET', (selected.size ? equipmentList.filter((d) => selected.has(d.id)) : filtered).filter((d) => categoryOf(d) === 'hvac').map((d) => d.id), 24, 'AC policy')}><Thermometer size={14} /> ACs → 24°C</button>}
                    {selected.size > 0 && <button className="btn btn-ghost btn-sm" onClick={() => setSelected(new Set())}>Clear selection</button>}
                </div>
            </div>

            {filtered.length === 0 && <div className="campus-empty card-glass">No devices match these filters.</div>}

            {/* Rooms view */}
            {f.view === 'rooms' && tree.map((b) => (
                <section key={b.block} className="campus-block">
                    {!f.block && <h2 className="campus-block-title"><span className="block-badge">{b.block}</span> {b.name}</h2>}
                    {b.floors.map((fl) => {
                        const devs = fl.rooms.flatMap((r) => r.devices);
                        const on = devs.filter((d) => d.status);
                        return (
                            <div key={fl.floor} className="campus-floor">
                                <div className="floor-head">
                                    <h3><Layers size={16} /> {floorLabel(fl.floor)}</h3>
                                    <span className="text-secondary">{fl.rooms.length} rooms · {on.length}/{devs.length} on · {kw(on.reduce((s, d) => s + (d.currentWatts ?? d.power), 0))} kW</span>
                                    {on.length > 0 && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => bulk('OFF', idsOf(devs), undefined, `${b.block} ${floorLabel(fl.floor)}`)}><Power size={13} /> Floor off</button>}
                                </div>
                                <div className="room-grid">
                                    {fl.rooms.map((r) => {
                                        const ron = r.devices.filter((d) => d.status);
                                        const w = ron.reduce((s, d) => s + (d.currentWatts ?? d.power), 0);
                                        const waste = afterHours && ron.some((d) => !d.essential && SCHEDULED_SPACES.includes(d.roomType));
                                        const cats = [...new Set(r.devices.map(categoryOf))];
                                        return (
                                            <button key={r.room} className={`room-tile ${ron.length ? 'on' : ''} ${waste ? 'waste' : ''}`} onClick={() => setRoomOpen(r.room)}>
                                                <div className="room-top"><strong>{r.room}</strong>{waste && <AlertTriangle size={13} className="room-warn" />}</div>
                                                <div className="room-label">{r.label.replace(r.room, '').trim() || r.roomType}</div>
                                                <div className="room-cats">
                                                    {cats.map((c) => { const C = CAT[c]?.icon || Zap; const lit = r.devices.some((d) => categoryOf(d) === c && d.status); return <C key={c} size={14} className={lit ? `lit cat-${c}` : ''} />; })}
                                                </div>
                                                <div className="room-foot"><span>{ron.length}/{r.devices.length} on</span><b>{kw(w)} kW</b></div>
                                                {roomKwhToday.has(r.room) && <div className="room-today">{roomKwhToday.get(r.room)} kWh today</div>}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        );
                    })}
                </section>
            ))}

            {/* List view */}
            {f.view === 'list' && filtered.length > 0 && (
                <div className="campus-list card-glass">
                    <div className="list-head">
                        <input type="checkbox" checked={pageItems.length > 0 && pageItems.every((d) => selected.has(d.id))}
                            onChange={(e) => setSelected((s) => { const n = new Set(s); pageItems.forEach((d) => (e.target.checked ? n.add(d.id) : n.delete(d.id))); return n; })} aria-label="Select page" />
                        <span>Device</span><span>Draw</span>
                    </div>
                    {pageItems.map((d) => <DeviceRow key={d.id} d={d} onToggle={toggle} onValue={setValue} selectable selected={selected.has(d.id)} onSelect={toggleSelect} showRoom />)}
                    {pages > 1 && (
                        <div className="list-pager">
                            <button className="btn btn-ghost btn-sm" disabled={page === 0} onClick={() => setPage(page - 1)}>‹ Prev</button>
                            <span>Page {page + 1} / {pages} · {filtered.length} devices</span>
                            <button className="btn btn-ghost btn-sm" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Next ›</button>
                        </div>
                    )}
                </div>
            )}

            {/* Heatmap view */}
            {f.view === 'heatmap' && tree.map((b) => {
                // colour = share of the room's own rated capacity that is running right now
                return (
                    <section key={b.block} className="campus-heat card-glass">
                        <h3><span className="block-badge">{b.block}</span> {b.name} <small className="text-secondary">— live load as % of each room's capacity</small></h3>
                        {[...b.floors].reverse().map((fl) => (
                            <div key={fl.floor} className="heat-row">
                                <span className="heat-floor">{floorLabel(fl.floor)}</span>
                                <div className="heat-cells">
                                    {fl.rooms.map((r) => {
                                        const w = r.devices.reduce((s, d) => s + (d.status ? (d.currentWatts ?? d.power) : 0), 0);
                                        const rated = Math.max(1, r.devices.reduce((s, d) => s + d.power, 0));
                                        const i = Math.min(1, w / rated);
                                        return (
                                            <button key={r.room} className="heat-cell" onClick={() => setRoomOpen(r.room)} title={`${r.label}: ${kw(w)} of ${kw(rated)} kW rated (${Math.round(i * 100)}%)`}
                                                style={{ background: w ? `hsla(${Math.round(140 - i * 140)}, 80%, 45%, ${0.25 + i * 0.7})` : 'var(--bg-tertiary)' }}>
                                                <strong>{r.room.replace(/^[A-Z]+-/, '')}</strong><span>{w ? `${kw(w)} kW` : 'off'}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                        <div className="heat-legend"><span>idle</span><div /><span>full capacity</span></div>
                    </section>
                );
            })}

            {/* Room drawer */}
            {roomOpen && (
                <div className="room-drawer-overlay" onClick={() => setRoomOpen(null)}>
                    <aside className="room-drawer" onClick={(e) => e.stopPropagation()}>
                        <div className="drawer-head">
                            <div>
                                <h2>{roomOpen}</h2>
                                <p className="text-secondary">{room[0]?.zone} · {room.filter((d) => d.status).length}/{room.length} on · {kw(room.reduce((s, d) => s + (d.status ? (d.currentWatts ?? d.power) : 0), 0))} kW</p>
                            </div>
                            <button className="btn btn-ghost" onClick={() => setRoomOpen(null)} aria-label="Close"><X size={20} /></button>
                        </div>
                        <div className="drawer-actions">
                            <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => bulk('OFF', idsOf(room), undefined, `Room ${roomOpen}`)}><Power size={14} /> All off</button>
                            <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => bulk('ON', idsOf(room), undefined, `Room ${roomOpen}`)}><Zap size={14} /> All on</button>
                            {room.some((d) => categoryOf(d) === 'hvac' && !d.essential) && <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => bulk('SET', idsOf(room.filter((d) => categoryOf(d) === 'hvac')), 24, `Room ${roomOpen}`)}><Thermometer size={14} /> ACs → 24°C</button>}
                        </div>
                        <div className="drawer-list">
                            {room.map((d) => <DeviceRow key={d.id} d={d} onToggle={toggle} onValue={setValue} />)}
                        </div>
                    </aside>
                </div>
            )}

            {showAdd && <AddDeviceModal equipmentList={equipmentList} onClose={() => setShowAdd(false)} onAdd={async (data) => { await addEquipment(data); flash(`Added ${data.name}`); loadOverview(); }} />}
            {toast && <div className="campus-toast">{toast}</div>}
        </div>
    );
};

const TEMPLATES = {
    hvac: { name: 'AC', type: 'Cooling', power: 1800, minScale: 16, maxScale: 30, unit: '°C', value: 24 },
    lighting: { name: 'Lights', type: 'Lighting', power: 400, minScale: 0, maxScale: 100, unit: '%', value: 100 },
    fans: { name: 'Ceiling Fans', type: 'Ventilation', power: 300, minScale: 1, maxScale: 5, unit: 'Level', value: 3 },
    it: { name: 'Workstations', type: 'Compute', power: 1200, minScale: null, maxScale: null, unit: '' },
    av: { name: 'Projector', type: 'Appliance', power: 300, minScale: null, maxScale: null, unit: '' },
    lab: { name: 'Lab Equipment', type: 'Appliance', power: 3000, minScale: null, maxScale: null, unit: '' },
    kitchen: { name: 'Appliance', type: 'Appliance', power: 1000, minScale: null, maxScale: null, unit: '' },
    infra: { name: 'Utility', type: 'Appliance', power: 2000, minScale: null, maxScale: null, unit: '' },
};

const AddDeviceModal = ({ equipmentList, onClose, onAdd }) => {
    const blocks = [...new Map(equipmentList.filter((d) => d.block).map((d) => [d.block, d.blockName])).entries()];
    const [form, setForm] = useState({ block: blocks[0]?.[0] || 'A', floor: '0', room: '', category: 'hvac', name: '', power: TEMPLATES.hvac.power });
    const rooms = [...new Map(equipmentList.filter((d) => d.block === form.block && String(d.floor ?? 0) === form.floor).map((d) => [d.room, d])).values()];
    const floors = [...new Set(equipmentList.filter((d) => d.block === form.block).map((d) => d.floor ?? 0))].sort((a, b) => a - b);
    const submit = async (e) => {
        e.preventDefault();
        const ref = rooms.find((r) => r.room === form.room);
        const tpl = TEMPLATES[form.category];
        const roomName = ref ? ref.zone.split(' · ').pop() : form.room;
        await onAdd({
            ...tpl, category: form.category, power: Number(form.power), block: form.block, blockName: blocks.find((b) => b[0] === form.block)?.[1],
            floor: Number(form.floor), room: form.room, roomType: ref?.roomType || 'classroom',
            name: `${roomName} · ${form.name || tpl.name}`, zone: ref?.zone || `Block ${form.block} · ${floorLabel(Number(form.floor))} · ${form.room}`,
        });
        onClose();
    };
    return (
        <div className="room-drawer-overlay center" onClick={onClose}>
            <form className="add-modal card-glass" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
                <h2>Add device</h2>
                <label>Block<select value={form.block} onChange={(e) => setForm({ ...form, block: e.target.value, floor: '0', room: '' })}>{blocks.map(([b, n]) => <option key={b} value={b}>{b} — {n}</option>)}</select></label>
                <label>Floor<select value={form.floor} onChange={(e) => setForm({ ...form, floor: e.target.value, room: '' })}>{floors.map((fl) => <option key={fl} value={String(fl)}>{floorLabel(fl)}</option>)}</select></label>
                <label>Room<select required value={form.room} onChange={(e) => setForm({ ...form, room: e.target.value })}><option value="">Choose a room…</option>{rooms.map((r) => <option key={r.room} value={r.room}>{r.zone.split(' · ').pop()}</option>)}</select></label>
                <label>Type<select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value, power: TEMPLATES[e.target.value].power })}>{CATEGORIES.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}</select></label>
                <label>Name<input placeholder={TEMPLATES[form.category].name} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
                <label>Rated power (W)<input type="number" min="1" required value={form.power} onChange={(e) => setForm({ ...form, power: e.target.value })} /></label>
                <div className="add-actions"><button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" type="submit">Add device</button></div>
            </form>
        </div>
    );
};

export default EquipmentControl;
