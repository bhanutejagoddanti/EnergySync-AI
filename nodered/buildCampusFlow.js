/**
 * Generates energisync-campus-flow.json — a Node-RED tab laid out as the campus tree:
 *
 *   Main ──► Block A ──► Ground ──► A-001 ──► AC 1, AC 2, Lights Front, Lights Back, Ceiling Fans, Projector
 *        │           ├─► Level 1 ──► A-101 … A-1F Corridor
 *        │           └─► …
 *        ├─► Block B ──► …
 *        └─► Block C ──► …
 *
 * Every 20 s Main sends a tick down the tree; each Room node simulates its own devices
 * (class timetable, occupancy, things left on after class) and publishes telemetry.
 * Commands from EnergiSync enter at Main and are routed Block → Level → Room.
 *
 *   node nodered/buildCampusFlow.js            # write the JSON (Node-RED menu → Import)
 *   node nodered/buildCampusFlow.js --deploy   # also add/replace the tab on http://localhost:1880
 *
 * Topics:  energysync/campus/control/{id}    ← commands
 *          energysync/campus/telemetry/{id}  → { id, status, value, power }
 *          energysync/campus/meter/{block}   → { block, kw, on, devices }
 */
const fs = require('fs');
const path = require('path');

// --docker: self-contained flow for the all-in-one container (API on 127.0.0.1:5000, own broker config,
// device list refreshed every minute so it recovers if Node-RED starts before the API)
const DOCKER = process.argv.includes('--docker');
const API = process.env.ENERGISYNC_API || (DOCKER ? 'http://127.0.0.1:5000' : 'http://localhost:5000');
const NODERED = process.env.NODERED_URL || 'http://127.0.0.1:1880'; // IPv4: Node-RED listens on 0.0.0.0/127.0.0.1
const BROKER_ID = process.env.NODERED_BROKER_ID || (DOCKER ? 'esc_broker' : 'hivemq_broker');
const TAB = 'energisync_campus_tab';
const TAB_LABEL = 'EnergiSync Campus';
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '_');
const nid = (s) => `esc_${slug(s)}`;
const levelLabel = (f) => (f === 0 ? 'Ground' : `Level ${f}`);

// ── Load the campus structure (live API first, config file as fallback) ──────
const loadDevices = async () => {
    try {
        const res = await fetch(`${API}/api/equipment`);
        if (res.ok) return (await res.json()).filter((d) => d.id >= 1000 && d.block);
    } catch { /* API not running */ }
    return require('../backend/config/campus').buildCampusDevices();
};

const buildTree = (devices) => {
    const blocks = new Map();
    for (const d of devices) {
        const b = blocks.get(d.block) || { block: d.block, name: d.blockName || `Block ${d.block}`, levels: new Map() };
        const f = d.floor ?? 0;
        const l = b.levels.get(f) || { floor: f, rooms: new Map() };
        const r = l.rooms.get(d.room) || { room: d.room, label: (d.zone || d.room).split(' · ').pop(), roomType: d.roomType, devices: 0, ratedKw: 0, list: [] };
        r.devices += 1; r.ratedKw += d.power / 1000;
        r.list.push({ id: d.id, name: d.name.split(' · ').pop(), category: d.category, power: d.power, unit: d.unit, essential: d.essential });
        l.rooms.set(d.room, r); b.levels.set(f, l); blocks.set(d.block, b);
    }
    return [...blocks.values()].sort((a, b) => a.block.localeCompare(b.block)).map((b) => ({
        ...b,
        levels: [...b.levels.values()].sort((x, y) => x.floor - y.floor).map((l) => ({
            ...l,
            rooms: [...l.rooms.values()].map((r) => ({ ...r, list: r.list.sort((a, b2) => a.id - b2.id) })).sort((x, y) => {
                const rank = (r) => (r.roomType === 'corridor' ? 1 : r.roomType === 'infra' ? 2 : 0);
                return rank(x) - rank(y) || x.room.localeCompare(y.room);
            }),
        })),
    }));
};

// ── Function node code ───────────────────────────────────────────────────────
const MAIN_CODE = (blocks) => `
// MAIN — campus controller.
//  • device list from the EnergiSync API → registry (flow context)
//  • tick → sent to every block
//  • command from EnergiSync → routed to the block that owns the device
const BLOCKS = ${JSON.stringify(blocks)};
if (Array.isArray(msg.payload)) {
    const old = flow.get('campus') || {};
    const reg = {};
    for (const d of msg.payload) {
        if (d.id < 1000 || !d.block) continue;
        reg[d.id] = { id: d.id, name: d.name, block: d.block, floor: d.floor ?? 0, room: d.room, roomType: d.roomType, category: d.category,
            type: d.type, power: d.power, unit: d.unit, essential: d.essential, status: d.status, value: d.value, manualUntil: (old[d.id] || {}).manualUntil || 0 };
    }
    flow.set('campus', reg);
    node.status({ fill: 'green', shape: 'dot', text: Object.keys(reg).length + ' devices · ' + BLOCKS.length + ' blocks' });
    return null;
}
const reg = flow.get('campus') || {};
if (msg.topic && String(msg.topic).startsWith('energysync/campus/control/')) {
    const id = (msg.payload && msg.payload.id) || Number(String(msg.topic).split('/').pop());
    const d = reg[id];
    if (!d) { node.status({ fill: 'yellow', shape: 'ring', text: 'unknown device ' + id }); return null; }
    msg.kind = 'command'; msg.block = d.block; msg.floor = d.floor; msg.room = d.room; msg.deviceId = id;
    const out = BLOCKS.map(() => null);
    out[BLOCKS.indexOf(d.block)] = msg;
    node.status({ fill: 'blue', shape: 'dot', text: 'command → ' + d.room });
    return out;
}
// tick
const devs = Object.values(reg);
const on = devs.filter((d) => d.status);
node.status({ fill: devs.length ? 'green' : 'red', shape: 'dot', text: devs.length ? on.length + '/' + devs.length + ' on · ' + (on.reduce((s, d) => s + d.power, 0) / 1000).toFixed(1) + ' kW' : 'waiting for device list' });
if (!devs.length) return null;
return BLOCKS.map(() => ({ kind: 'tick', ts: Date.now() }));`;

const BLOCK_CODE = (block, floors) => `
// BLOCK ${block} — forwards ticks to its levels, routes commands by floor,
// and publishes the block smart-meter reading (last output).
const FLOORS = ${JSON.stringify(floors)};
const out = FLOORS.map(() => null);
if (msg.kind === 'command') {
    out[FLOORS.indexOf(msg.floor)] = msg;
    return out.concat([null]);
}
const devs = Object.values(flow.get('campus') || {}).filter((d) => d.block === '${block}');
const on = devs.filter((d) => d.status);
const kw = on.reduce((s, d) => s + d.power, 0) / 1000;
node.status({ fill: on.length ? 'green' : 'grey', shape: 'dot', text: on.length + '/' + devs.length + ' on · ' + kw.toFixed(1) + ' kW' });
const meter = { topic: 'energysync/campus/meter/${block}', payload: { block: '${block}', kw: Math.round(kw * 100) / 100, on: on.length, devices: devs.length, ts: new Date().toISOString() } };
return FLOORS.map(() => ({ kind: 'tick', ts: msg.ts })).concat([meter]);`;

const LEVEL_CODE = (block, floor, rooms) => `
// ${levelLabel(floor).toUpperCase()} of Block ${block} — forwards ticks to its rooms, routes commands by room.
const ROOMS = ${JSON.stringify(rooms)};
if (msg.kind === 'command') {
    const out = ROOMS.map(() => null);
    out[ROOMS.indexOf(msg.room)] = msg;
    return out;
}
const devs = Object.values(flow.get('campus') || {}).filter((d) => d.block === '${block}' && d.floor === ${floor});
const on = devs.filter((d) => d.status);
node.status({ fill: on.length ? 'green' : 'grey', shape: 'ring', text: ROOMS.length + ' rooms · ' + on.length + ' on · ' + (on.reduce((s, d) => s + d.power, 0) / 1000).toFixed(1) + ' kW' });
return ROOMS.map(() => ({ kind: 'tick', ts: msg.ts }));`;

const ROOM_CODE = (room, roomType, deviceIds) => `
// ROOM ${room} (${roomType}) — simulates this room's devices and sends each
// device's state to its own Device node (one output per device).
// Devices changed from EnergiSync are left alone (OFF: 30 min, ON/SET: 10 min).
const ROOM = ${JSON.stringify(room)};
const TYPE = ${JSON.stringify(roomType)};
const DEVICE_IDS = ${JSON.stringify(deviceIds)};
const reg = flow.get('campus') || {};
const ds = Object.values(reg).filter((d) => d.room === ROOM);
const now = new Date(), h = now.getHours(), dow = now.getDay(), t = now.getTime();
const weekday = dow >= 1 && dow <= 5, saturday = dow === 6;
const inClassHours = (weekday && h >= 9 && h < 17) || (saturday && h >= 9 && h < 13);
const hot = [0.15, 0.25, 0.55, 0.85, 1, 0.9, 0.7, 0.7, 0.75, 0.6, 0.35, 0.2][now.getMonth()];
const flip = (p) => Math.random() < p;
const telemetry = (d, extra) => ({ topic: 'energysync/campus/telemetry/' + d.id, payload: Object.assign({ id: d.id, room: ROOM, status: d.status ? 'ON' : 'OFF', value: d.value, power: d.status ? d.power : 0, ts: now.toISOString() }, extra || {}) });
const out = DEVICE_IDS.map(() => []);
const emit = (m) => { const i = DEVICE_IDS.indexOf(m.payload.id); if (i >= 0) out[i].push(m); };
const status = () => {
    const on = ds.filter((d) => d.status);
    const kw = on.reduce((s, d) => s + d.power, 0) / 1000;
    node.status({ fill: on.length ? (r.leftOn ? 'yellow' : 'green') : 'grey', shape: 'dot', text: on.length + '/' + ds.length + ' on · ' + kw.toFixed(1) + ' kW' + (r.leftOn ? ' · left on!' : '') });
};
const r = context.get('room') || { occupied: false, leftOn: false };

// ── Command from EnergiSync ──
if (msg.kind === 'command') {
    const p = msg.payload || {};
    const d = reg[msg.deviceId];
    if (d) {
        if (p.command === 'ON') d.status = true;
        else if (p.command === 'OFF') d.status = false;
        else if (p.status) d.status = p.status === 'ON';
        if (typeof p.value === 'number') d.value = p.value;
        // hold the user's decision: OFF for 30 min, ON/SET for 10 min, before people "walk in" again
        d.manualUntil = t + ((p.command === 'OFF' || p.status === 'OFF') ? 30 : 10) * 60 * 1000;
        flow.set('campus', reg);
        emit(telemetry(d, { ack: true }));
    }
    status();
    return out;
}

// ── Tick: simulate ──
const set = (d, on, value) => {
    if (d.manualUntil > t) return;
    if (d.status === on && (value === undefined || d.value === value)) return;
    d.status = on;
    if (value !== undefined) d.value = value;
    emit(telemetry(d));
};
// first tick after (re)deploy: show every device's current state on its node
if (!r.init) { r.init = true; ds.forEach((d) => emit(telemetry(d))); }

if (['classroom', 'computerLab', 'engineeringLab'].includes(TYPE)) {
    const was = r.occupied || r.leftOn;
    if (!r.occupied && inClassHours && flip(0.06)) { r.occupied = true; r.leftOn = false; }         // class starts
    else if (r.occupied && (flip(0.04) || !inClassHours)) { r.occupied = false; r.leftOn = flip(0.15); } // class ends (15%: forgot to switch off)
    else if (r.leftOn && flip(0.02)) r.leftOn = false;                                             // caretaker round
    const on = r.occupied || r.leftOn;
    if (on !== was || !r.plan) {
        r.plan = {};
        const setpoint = 21 + Math.floor(Math.random() * 3);
        ds.forEach((d) => {
            if (d.category === 'hvac') r.plan[d.id] = [on && (hot > 0.3 || flip(0.3)), on ? setpoint : undefined];
            else if (d.category === 'av') r.plan[d.id] = [r.occupied && flip(0.7)];
            else if (d.category === 'it') r.plan[d.id] = [on || flip(0.05)];
            else if (d.category === 'lab') r.plan[d.id] = [r.occupied && flip(0.5)];
            else r.plan[d.id] = [on];
        });
        ds.forEach((d) => set(d, r.plan[d.id][0], r.plan[d.id][1]));
    }
} else if (TYPE === 'faculty' || TYPE === 'office') {
    const open = (weekday && h >= 9 && h < 18) || (saturday && h >= 9 && h < 13);
    if (open !== r.occupied && flip(open ? 0.3 : 0.1)) r.occupied = open;
    if (r.applied !== r.occupied) { r.applied = r.occupied; ds.forEach((d) => set(d, d.category === 'hvac' ? r.occupied && hot > 0.2 : d.category === 'it' ? r.occupied || flip(0.1) : r.occupied)); }
} else if (['seminar', 'auditorium', 'conference'].includes(TYPE)) {
    if (!r.occupied && inClassHours && flip(0.01)) r.occupied = true;
    else if (r.occupied && flip(0.03)) r.occupied = false;
    if (r.applied !== r.occupied) { r.applied = r.occupied; ds.forEach((d) => set(d, r.occupied && (d.category !== 'hvac' || hot > 0.2))); }
} else if (TYPE === 'library') {
    const open = dow === 0 ? h >= 10 && h < 17 : h >= 8 && h < 22;
    if (r.applied !== open) { r.applied = open; ds.forEach((d) => set(d, open && (d.category !== 'hvac' || hot > 0.25 || d.name.includes('AC 1')))); }
} else if (TYPE === 'cafeteria') {
    const open = dow !== 0 && h >= 7 && h < 20;
    ds.forEach((d) => {
        if (d.essential) set(d, true);
        else if (d.type === 'Heating') set(d, d.status ? flip(0.9) : (h === 7 || h === 12 || h === 18) && flip(0.2));
        else if (d.name.includes('Coffee')) set(d, open && (d.status ? flip(0.9) : flip(0.1)));
        else set(d, open);
    });
} else if (TYPE === 'serverRoom') {
    ds.forEach((d) => set(d, true));   // essential: always running
} else if (TYPE === 'corridor') {
    ds.forEach((d) => set(d, d.category === 'lighting'
        ? (h >= 18 && h < 23) || (h >= 6 && h < 8) || (d.status && flip(0.98))
        : (d.status ? flip(0.85) : flip(weekday && h >= 8 && h < 18 ? 0.15 : 0.02))));
} else if (TYPE === 'infra') {
    ds.forEach((d) => {
        if (/Lift/.test(d.name)) set(d, h >= 8 && h < 19 && dow !== 0 && (d.status ? flip(0.5) : flip(0.2)));
        else if (/Pump/.test(d.name)) set(d, h === 6 || h === 18 || h === 19);
        else if (/EV Charger/.test(d.name)) set(d, d.status ? flip(0.97) : weekday && h >= 9 && h < 13 && flip(0.05));
        else if (/Street/.test(d.name)) set(d, h >= 18 || h < 6);
    });
}
context.set('room', r);
flow.set('campus', reg);
status();
return out;`;

const DEVICE_CODE = (d) => `
// DEVICE ${d.id} — ${d.name} (${d.power} W${d.essential ? ', essential' : ''})
// Shows the live state and publishes it to EnergiSync.
const p = msg.payload || {};
const on = p.status === 'ON';
const val = p.value !== undefined && p.value !== null && ${JSON.stringify(Boolean(d.unit))} ? ' · ' + p.value + ${JSON.stringify(d.unit === 'Level' ? ' lvl' : d.unit || '')} : '';
node.status({ fill: on ? 'green' : 'grey', shape: on ? 'dot' : 'ring', text: (on ? 'ON' : 'OFF') + val + (on ? ' · ' + (p.power / 1000).toFixed(2) + ' kW' : '') + (p.ack ? ' ✓' : '') });
return msg;`;

const ICONS = {
    hvac: 'font-awesome/fa-snowflake-o', lighting: 'font-awesome/fa-lightbulb-o', fans: 'font-awesome/fa-asterisk', it: 'font-awesome/fa-desktop',
    av: 'font-awesome/fa-film', lab: 'font-awesome/fa-flask', kitchen: 'font-awesome/fa-coffee', infra: 'font-awesome/fa-plug',
};
const iconFor = (d) => (/server/i.test(d.name) ? 'font-awesome/fa-server' : /lift/i.test(d.name) ? 'font-awesome/fa-arrows-v'
    : /ev charger/i.test(d.name) ? 'font-awesome/fa-car' : /pump/i.test(d.name) ? 'font-awesome/fa-tint' : ICONS[d.category] || 'font-awesome/fa-bolt');

// ── Build nodes with a tree layout ───────────────────────────────────────────
const X = { inject: 120, main: 330, block: 560, level: 800, room: 1060, device: 1340, out: 1640 };
const ROW = 54;

const build = (tree) => {
    const nodes = [{ id: TAB, type: 'tab', label: TAB_LABEL, disabled: false, info: 'Campus tree: Main → Block → Level → Room. Generated by nodered/buildCampusFlow.js — re-run with --deploy after changing the campus layout.' }];
    const blockColors = ['#bbf7d0', '#fde68a', '#fbcfe8', '#bfdbfe'];
    let y = 120;
    const blockNodes = [];

    for (const [bi, b] of tree.entries()) {
        const groupMembers = [];
        const blockTop = y;
        const levelNodes = [];
        for (const l of b.levels) {
            const levelTop = y;
            const roomIds = [];
            for (const r of l.rooms) {
                const id = nid(`room_${r.room}`);
                roomIds.push(id);
                const roomTop = y;
                const deviceIds = [];
                for (const d of r.list) {
                    const did = nid(`dev_${d.id}`);
                    deviceIds.push(did);
                    nodes.push({
                        id: did, type: 'function', z: TAB, g: nid(`g_${b.block}`), name: `${d.name}${d.essential ? ' 🛡' : ''}`,
                        func: DEVICE_CODE(d).trim(), outputs: 1, timeout: 0, noerr: 0, initialize: '', finalize: '', libs: [], icon: iconFor(d),
                        x: X.device, y, wires: [[nid(`out_${b.block}`)]],
                    });
                    groupMembers.push(did);
                    y += ROW;
                }
                nodes.push({
                    id, type: 'function', z: TAB, g: nid(`g_${b.block}`), name: (() => { const rest = r.label.replace(r.room, '').trim(); return rest ? `${r.room} · ${rest}` : r.room; })(),
                    func: ROOM_CODE(r.room, r.roomType, r.list.map((d) => d.id)).trim(), outputs: r.list.length, timeout: 0, noerr: 0, initialize: '', finalize: '', libs: [],
                    outputLabels: r.list.map((d) => d.name), icon: 'font-awesome/fa-home',
                    x: X.room, y: Math.round((roomTop + y - ROW) / 2), wires: deviceIds.map((did) => [did]),
                });
                groupMembers.push(id);
                y += 14; // gap between rooms
            }
            const levelY = Math.round((levelTop + y - ROW) / 2);
            const lid = nid(`level_${b.block}_${l.floor}`);
            nodes.push({
                id: lid, type: 'function', z: TAB, g: nid(`g_${b.block}`), name: `${levelLabel(l.floor)}`,
                func: LEVEL_CODE(b.block, l.floor, l.rooms.map((r) => r.room)).trim(), outputs: l.rooms.length, timeout: 0, noerr: 0, initialize: '', finalize: '', libs: [],
                outputLabels: l.rooms.map((r) => r.room), icon: 'font-awesome/fa-bars', x: X.level, y: levelY, wires: roomIds.map((rid) => [rid]),
            });
            groupMembers.push(lid);
            levelNodes.push(lid);
            y += 16; // gap between levels
        }
        const blockY = Math.round((blockTop + y - ROW) / 2);
        const bid = nid(`block_${b.block}`);
        nodes.push({
            id: bid, type: 'function', z: TAB, g: nid(`g_${b.block}`), name: `Block ${b.block}`,
            func: BLOCK_CODE(b.block, b.levels.map((l) => l.floor)).trim(), outputs: b.levels.length + 1, timeout: 0, noerr: 0, initialize: '', finalize: '', libs: [],
            outputLabels: [...b.levels.map((l) => levelLabel(l.floor)), 'block meter'], icon: 'font-awesome/fa-building', x: X.block, y: blockY,
            wires: [...levelNodes.map((lid) => [lid]), [nid(`out_${b.block}`)]],
        });
        nodes.push({
            id: nid(`out_${b.block}`), type: 'mqtt out', z: TAB, g: nid(`g_${b.block}`), name: `Block ${b.block} telemetry`, topic: '', qos: '0', retain: 'false',
            respTopic: '', contentType: '', userProps: '', correl: '', expiry: '', broker: BROKER_ID, x: X.out, y: blockY, wires: [],
        });
        groupMembers.push(bid, nid(`out_${b.block}`));
        nodes.push({
            id: nid(`g_${b.block}`), type: 'group', z: TAB, name: `🏫 Block ${b.block} — ${b.name}`, nodes: groupMembers,
            style: { label: true, fill: blockColors[bi % blockColors.length], 'fill-opacity': '0.22', color: '#000000' },
            x: X.block - 90, y: blockTop - 40, w: X.out - X.block + 230, h: y - blockTop + 20,
        });
        blockNodes.push(bid);
        y += 60; // gap between blocks
    }

    // Main + inputs (vertically centred on the tree)
    const midY = Math.round(y / 2);
    const mainId = nid('main');
    nodes.push(
        { id: nid('load'), type: 'inject', z: TAB, g: nid('g_main'), name: DOCKER ? 'Load devices (1 min)' : 'Load devices (10 min)', props: [], repeat: DOCKER ? '60' : '600', crontab: '', once: true, onceDelay: DOCKER ? '15' : '2', topic: '', x: X.inject + 30, y: midY - 90, wires: [[nid('http')]] },
        { id: nid('http'), type: 'http request', z: TAB, g: nid('g_main'), name: 'GET /api/equipment', method: 'GET', ret: 'obj', paytoqs: 'ignore', url: `${API}/api/equipment`, tls: '', persist: false, proxy: '', insecureHTTPParser: false, authType: '', senderr: false, headers: [], x: X.inject + 50, y: midY - 45, wires: [[mainId]] },
        { id: nid('tick'), type: 'inject', z: TAB, g: nid('g_main'), name: 'Tick (20 s)', props: [], repeat: '20', crontab: '', once: true, onceDelay: '6', topic: '', x: X.inject + 10, y: midY, wires: [[mainId]] },
        { id: nid('cmd_in'), type: 'mqtt in', z: TAB, g: nid('g_main'), name: 'EnergiSync commands', topic: 'energysync/campus/control/+', qos: '1', datatype: 'json', broker: BROKER_ID, nl: false, rap: true, rh: 0, inputs: 0, x: X.inject + 40, y: midY + 45, wires: [[mainId]] },
        {
            id: mainId, type: 'function', z: TAB, g: nid('g_main'), name: 'MAIN — Campus', func: MAIN_CODE(tree.map((b) => b.block)).trim(), outputs: tree.length,
            timeout: 0, noerr: 0, initialize: '', finalize: '', libs: [], outputLabels: tree.map((b) => `Block ${b.block}`), icon: 'font-awesome/fa-university', x: X.main + 40, y: midY, wires: blockNodes.map((b) => [b]),
        },
        {
            id: nid('g_main'), type: 'group', z: TAB, name: '⚡ Main', nodes: [nid('load'), nid('http'), nid('tick'), nid('cmd_in'), mainId],
            style: { label: true, fill: '#c7d2fe', 'fill-opacity': '0.3', color: '#000000' }, x: 14, y: midY - 130, w: X.main + 130, h: 210,
        },
    );
    return nodes;
};

(async () => {
    const devices = await loadDevices();
    const tree = buildTree(devices);
    const nodes = build(tree);
    let outFile = path.join(__dirname, 'energisync-campus-flow.json');
    if (DOCKER) {
        // include the MQTT broker config node so the flow runs in a fresh Node-RED
        nodes.push({
            id: BROKER_ID, type: 'mqtt-broker', name: 'HiveMQ Public Broker', broker: process.env.MQTT_HOST || 'broker.hivemq.com', port: process.env.MQTT_PORT || '1883',
            clientid: '', autoConnect: true, usetls: false, protocolVersion: '4', keepalive: '60', cleansession: true, autoUnsubscribe: true,
            birthTopic: '', birthQos: '0', birthPayload: '', birthMsg: {}, closeTopic: '', closeQos: '0', closePayload: '', closeMsg: {},
            willTopic: '', willQos: '0', willPayload: '', willMsg: {}, userProps: '', sessionExpiry: '',
        });
        fs.mkdirSync(path.join(__dirname, 'docker'), { recursive: true });
        outFile = path.join(__dirname, 'docker', 'flows.json');
    }
    fs.writeFileSync(outFile, JSON.stringify(nodes, null, 2));
    const rooms = tree.reduce((s, b) => s + b.levels.reduce((x, l) => x + l.rooms.length, 0), 0);
    console.log(`Wrote ${outFile}: ${tree.length} blocks, ${tree.reduce((s, b) => s + b.levels.length, 0)} levels, ${rooms} rooms, ${devices.length} devices (${nodes.length} nodes)`);

    if (process.argv.includes('--deploy')) {
        let all;
        try { all = await (await fetch(`${NODERED}/flows`)).json(); } catch (e) {
            const why = e.cause?.code || e.cause?.errors?.[0]?.code || e.message;
            console.error(`❌ Node-RED is not reachable at ${NODERED} (${why}). Start it (node-red) and run this again, or import ${outFile} via the Node-RED menu.`);
            process.exitCode = 1;
            return;
        }
        const existing = (Array.isArray(all) ? all : all.flows).find((n) => n.type === 'tab' && n.label === TAB_LABEL);
        const tabId = existing ? existing.id : TAB;
        const body = { id: tabId, label: TAB_LABEL, info: nodes[0].info, nodes: nodes.slice(1).map((n) => ({ ...n, z: tabId })) };
        const res = await fetch(existing ? `${NODERED}/flow/${tabId}` : `${NODERED}/flow`, {
            method: existing ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json', 'Node-RED-Deployment-Type': 'flows' }, body: JSON.stringify(body),
        });
        console.log(`${existing ? 'Replaced' : 'Added'} tab "${TAB_LABEL}" on ${NODERED}: ${res.status} ${await res.text()}`);
    }
})();
