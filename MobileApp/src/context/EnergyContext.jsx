import { createContext, useState, useEffect, useCallback, useRef } from 'react';
import mqttClient from '../mqttService';
import { api } from '../api';

// eslint-disable-next-line react-refresh/only-export-components
export const EnergyContext = createContext();

const EQUIPMENT_POLL_MS = 6000;
const ANALYTICS_POLL_MS = 60000;

export const EnergyProvider = ({ children }) => {
    const [equipmentList, setEquipmentInternal] = useState([]);
    const [summary, setSummary] = useState(null);
    const [billingSummary, setBillingSummary] = useState({ month: '', grandTotalEnergy: 0, grandTotalCost: 0, projectedBill: 0, summaryByEquipment: [] });
    const [energyHistory, setEnergyHistory] = useState([]);
    const [zones, setZones] = useState([]);
    const [carbonData, setCarbonData] = useState({ totalEnergy: 0, totalEmissions: 0, co2Saved: 0, treesEquivalent: 0, byDevice: [], trend: [] });
    const [backendOnline, setBackendOnline] = useState(true);
    const [load, setLoad] = useState(null); // { kw, limitKw, overloaded, utilisationPct, heaviest, autopilot }
    const [mqttPowerKw, setMqttPowerKw] = useState(null); // null = no fresh meter telemetry
    const mqttStale = useRef(null);

    // ── Fetchers ───────────────────────────────────────────────────────────
    const fetchEquipment = useCallback(async () => {
        try {
            const [eq, ld] = await Promise.all([api('/equipment'), api('/optimizer/load').catch(() => null)]);
            setEquipmentInternal(eq);
            if (ld) setLoad(ld);
            setBackendOnline(true);
        } catch (e) {
            setBackendOnline(false);
            console.error('Error fetching equipment:', e.message);
        }
    }, []);

    const fetchAnalytics = useCallback(async () => {
        try {
            const [s, b, c] = await Promise.all([api('/analytics/summary?range=30d'), api('/equipment/usage/monthly'), api('/analytics/carbon-stats')]);
            setSummary(s);
            setBillingSummary(b);
            setCarbonData(c);
        } catch (e) {
            console.error('Error fetching analytics:', e.message);
        }
    }, []);

    const fetchZones = useCallback(async () => {
        try { setZones(await api('/zones')); } catch (e) { console.error('Error fetching zones:', e.message); }
    }, []);

    const refresh = useCallback(() => Promise.all([fetchEquipment(), fetchAnalytics()]), [fetchEquipment, fetchAnalytics]);

    useEffect(() => {
        const first = setTimeout(() => { refresh(); fetchZones(); }, 0);
        const eqTimer = setInterval(fetchEquipment, EQUIPMENT_POLL_MS);
        const anTimer = setInterval(fetchAnalytics, ANALYTICS_POLL_MS);
        return () => { clearTimeout(first); clearInterval(eqTimer); clearInterval(anTimer); };
    }, [refresh, fetchZones, fetchEquipment, fetchAnalytics]);

    // ── Live power (server-computed per-device draw, overridden by MQTT meter if present) ──
    const computedKw = equipmentList.reduce((s, e) => s + (e.currentWatts ?? (e.status ? e.power : 0)), 0) / 1000;
    const liveKw = mqttPowerKw !== null ? mqttPowerKw : computedKw;

    useEffect(() => {
        const tick = () => {
            const now = new Date();
            const time = now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
            setEnergyHistory((prev) => [...prev.slice(-29), { time, consumption: Number(liveKw.toFixed(3)) }]);
        };
        const first = setTimeout(tick, 0);
        const t = setInterval(tick, 5000);
        return () => { clearTimeout(first); clearInterval(t); };
    }, [liveKw]);

    useEffect(() => {
        const handle = (topic, message) => {
            try {
                if (!topic.includes('meter') && !topic.includes('equipment')) return;
                const data = JSON.parse(message.toString());
                const p = parseFloat(data.power);
                if (!Number.isNaN(p)) {
                    setMqttPowerKw(p > 100 ? p / 1000 : p);
                    clearTimeout(mqttStale.current);
                    mqttStale.current = setTimeout(() => setMqttPowerKw(null), 15000); // fall back if the meter goes quiet
                }
            } catch { /* ignore malformed telemetry */ }
        };
        mqttClient.on('message', handle);
        return () => mqttClient.off('message', handle);
    }, []);

    // ── Mutations ─────────────────────────────────────────────────────────
    const updateDevice = useCallback(async (id, changes) => {
        setEquipmentInternal((prev) => prev.map((e) => (e.id === id ? { ...e, ...changes } : e)));
        try {
            const updated = await api(`/equipment/${id}`, { method: 'PUT', body: changes });
            setEquipmentInternal((prev) => prev.map((e) => (e.id === id ? updated : e)));
            return updated;
        } catch (e) {
            console.error('Error updating equipment:', e.message);
            fetchEquipment();
            throw e;
        }
    }, [fetchEquipment]);

    // Backwards-compatible setter used by pages: diffs and syncs changed devices
    const setEquipment = (newOrFn) => {
        setEquipmentInternal((prev) => {
            const next = typeof newOrFn === 'function' ? newOrFn(prev) : newOrFn;
            next.forEach((n) => {
                const p = prev.find((x) => x.id === n.id);
                if (!p || p === n) return;
                const changes = {};
                ['status', 'value', 'schedule', 'name', 'zone', 'power', 'type'].forEach((k) => {
                    if (JSON.stringify(p[k]) !== JSON.stringify(n[k])) changes[k] = n[k];
                });
                if (Object.keys(changes).length) {
                    api(`/equipment/${n.id}`, { method: 'PUT', body: changes })
                        .then((u) => setEquipmentInternal((cur) => cur.map((e) => (e.id === u.id ? u : e))))
                        .catch((e) => { console.error('Error updating equipment:', e.message); fetchEquipment(); });
                }
            });
            return next;
        });
    };

    const addEquipment = async (data) => {
        try {
            const eq = await api('/equipment', { method: 'POST', body: data });
            setEquipmentInternal((prev) => [...prev, eq]);
            return eq;
        } catch (e) { console.error('Error adding equipment:', e.message); }
    };

    const deleteEquipment = async (id) => {
        try {
            await api(`/equipment/${id}`, { method: 'DELETE' });
            setEquipmentInternal((prev) => prev.filter((e) => e.id !== id));
            fetchAnalytics();
        } catch (e) { console.error('Error deleting equipment:', e.message); }
    };

    const addZone = async (zoneData) => {
        try {
            const z = await api('/zones', { method: 'POST', body: zoneData });
            setZones((prev) => [...prev, z]);
            return z;
        } catch (e) { console.error('Error adding zone:', e.message); }
    };

    const deleteZone = async (id) => {
        try {
            await api(`/zones/${id}`, { method: 'DELETE' });
            setZones((prev) => prev.filter((z) => z._id !== id));
        } catch (e) { console.error('Error deleting zone:', e.message); }
    };

    const value = {
        currentPower: liveKw.toFixed(2),
        currentPowerKw: liveKw,
        equipmentList,
        setEquipment,
        updateDevice,
        addEquipment,
        deleteEquipment,
        energyHistory,
        billingSummary,
        summary,
        zones,
        addZone,
        deleteZone,
        carbonData,
        monthlyTrend: carbonData.trend || [],
        backendOnline,
        load,
        refresh,
        refreshEquipment: fetchEquipment,
    };

    return <EnergyContext.Provider value={value}>{children}</EnergyContext.Provider>;
};
