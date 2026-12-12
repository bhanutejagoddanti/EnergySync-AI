/**
 * Campus layout used to generate the device inventory: Block → Floor → Room → Devices.
 * Device templates per room type. power = rated watts.
 * IDs are allocated from 1001 upwards in a stable order, so re-seeding is idempotent.
 */
const T = {
    ac: (n, w = 1800) => ({ name: `AC ${n}`, type: 'Cooling', category: 'hvac', power: w, value: 22, minScale: 16, maxScale: 30, unit: '°C' }),
    lights: (n, w = 400) => ({ name: `Lights ${n}`, type: 'Lighting', category: 'lighting', power: w, value: 100, minScale: 0, maxScale: 100, unit: '%' }),
    fans: (w = 300) => ({ name: 'Ceiling Fans', type: 'Ventilation', category: 'fans', power: w, value: 3, minScale: 1, maxScale: 5, unit: 'Level' }),
    projector: () => ({ name: 'Projector', type: 'Appliance', category: 'av', power: 300 }),
    smartboard: () => ({ name: 'Smart Board', type: 'Appliance', category: 'av', power: 150 }),
    pcs: (n, w) => ({ name: `Workstations (${n} PCs)`, type: 'Compute', category: 'it', power: w }),
    printer: () => ({ name: 'Printer', type: 'Appliance', category: 'it', power: 400 }),
};

const ROOMS = {
    classroom: () => [T.ac('1'), T.ac('2'), T.lights('Front'), T.lights('Back'), T.fans(), T.projector()],
    faculty: () => [T.ac('1', 1500), T.lights('Main', 300), T.fans(225), T.pcs(8, 1200), T.printer()],
    computerLab: () => [T.ac('1', 2500), T.ac('2', 2500), T.lights('Main', 600), T.pcs(30, 4500), T.projector()],
    engineeringLab: () => [T.ac('1', 2500), T.lights('Main', 600), { name: 'Lab Equipment', type: 'Appliance', category: 'lab', power: 5000 }, { name: 'Exhaust Fans', type: 'Ventilation', category: 'fans', power: 450, value: 3, minScale: 1, maxScale: 5, unit: 'Level' }],
    seminar: () => [T.ac('1', 2500), T.ac('2', 2500), T.lights('Main', 800), T.projector(), { name: 'Sound System', type: 'Appliance', category: 'av', power: 600, value: 50, minScale: 0, maxScale: 100, unit: '%' }],
    serverRoom: () => [
        { name: 'Server Racks', type: 'Compute', category: 'it', power: 6000, essential: true },
        { name: 'Precision AC', type: 'Cooling', category: 'hvac', power: 4000, value: 20, minScale: 16, maxScale: 26, unit: '°C', essential: true },
        { name: 'UPS', type: 'Appliance', category: 'infra', power: 800, essential: true },
    ],
    library: () => [T.ac('1', 2500), T.ac('2', 2500), T.ac('3', 2500), T.lights('Reading Hall', 900), T.lights('Stacks', 600), T.fans(450)],
    office: () => [T.ac('1', 1500), T.lights('Main', 300), T.pcs(6, 900), T.printer()],
    cafeteria: () => [
        { name: 'Refrigerator', type: 'Cooling', category: 'kitchen', power: 600, value: 4, minScale: 1, maxScale: 10, unit: '°C', essential: true },
        { name: 'Coffee Machine', type: 'Appliance', category: 'kitchen', power: 1500 },
        { name: 'Water Heater', type: 'Heating', category: 'kitchen', power: 3000, value: 60, minScale: 30, maxScale: 75, unit: '°C', shiftable: true },
        T.lights('Main', 600), T.fans(450),
    ],
    auditorium: () => [T.ac('Central 1', 5000), T.ac('Central 2', 5000), T.lights('Hall', 1500),
        { name: 'Stage Lights', type: 'Lighting', category: 'lighting', power: 3000, value: 100, minScale: 0, maxScale: 100, unit: '%' },
        { name: 'Sound System', type: 'Appliance', category: 'av', power: 1500, value: 60, minScale: 0, maxScale: 100, unit: '%' }, T.projector()],
    conference: () => [T.ac('1', 2000), T.lights('Main', 300), { name: 'Video Wall', type: 'Appliance', category: 'av', power: 450 }],
    corridor: () => [T.lights('Corridor', 600), { name: 'Water Cooler', type: 'Cooling', category: 'kitchen', power: 500, value: 10, minScale: 5, maxScale: 20, unit: '°C' }],
};

// Block → floors → rooms
const BLOCKS = [
    {
        block: 'A', blockName: 'Academic Block',
        infra: [{ name: 'Lift', type: 'Appliance', category: 'infra', power: 3700, essential: true }],
        floors: [0, 1, 2, 3].map((f) => ({
            floor: f,
            rooms: [
                { no: 1, type: 'classroom' }, { no: 2, type: 'classroom' }, { no: 3, type: 'classroom' },
                { no: 4, type: 'faculty' }, { no: 0, type: 'corridor' },
            ],
        })),
    },
    {
        block: 'B', blockName: 'Labs & Engineering',
        infra: [{ name: 'Lift', type: 'Appliance', category: 'infra', power: 3700, essential: true }],
        floors: [
            { floor: 0, rooms: [{ no: 1, type: 'serverRoom', label: 'Server Room' }, { no: 2, type: 'engineeringLab', label: 'Mechanical Lab' }, { no: 0, type: 'corridor' }] },
            { floor: 1, rooms: [{ no: 1, type: 'computerLab', label: 'Computer Lab 1' }, { no: 2, type: 'computerLab', label: 'Computer Lab 2' }, { no: 0, type: 'corridor' }] },
            { floor: 2, rooms: [{ no: 1, type: 'engineeringLab', label: 'Electronics Lab' }, { no: 2, type: 'seminar', label: 'Seminar Hall' }, { no: 0, type: 'corridor' }] },
        ],
    },
    {
        block: 'C', blockName: 'Library, Admin & Auditorium',
        infra: [
            { name: 'Lift', type: 'Appliance', category: 'infra', power: 3700, essential: true },
            { name: 'Water Pump', type: 'Appliance', category: 'infra', power: 5500, shiftable: true },
            { name: 'EV Charger 1', type: 'Appliance', category: 'infra', power: 7200, shiftable: true },
            { name: 'EV Charger 2', type: 'Appliance', category: 'infra', power: 7200, shiftable: true },
            { name: 'Street Lights', type: 'Lighting', category: 'lighting', power: 2400, value: 100, minScale: 0, maxScale: 100, unit: '%' },
        ],
        floors: [
            { floor: 0, rooms: [{ no: 1, type: 'library', label: 'Central Library' }, { no: 2, type: 'office', label: 'Admin Office' }, { no: 3, type: 'cafeteria', label: 'Cafeteria' }, { no: 0, type: 'corridor' }] },
            { floor: 1, rooms: [{ no: 1, type: 'auditorium', label: 'Auditorium' }, { no: 2, type: 'conference', label: 'Conference Room' }, { no: 3, type: 'office', label: "Principal's Office" }, { no: 0, type: 'corridor' }] },
        ],
    },
];

const ROOM_TYPE_LABEL = {
    classroom: 'Classroom', faculty: 'Faculty Room', computerLab: 'Computer Lab', engineeringLab: 'Lab', seminar: 'Seminar Hall',
    serverRoom: 'Server Room', library: 'Library', office: 'Office', cafeteria: 'Cafeteria', auditorium: 'Auditorium',
    conference: 'Conference', corridor: 'Corridor', infra: 'Utilities',
};

const floorLabel = (f) => (f === 0 ? 'Ground' : `Floor ${f}`);
const roomCode = (block, floor, no) => (no === 0 ? `${block}-${floor}F Corridor` : `${block}-${floor}${String(no).padStart(2, '0')}`);

/** Expand the layout into a flat device list (deterministic ids from 1001). */
const buildCampusDevices = () => {
    const out = [];
    let id = 1001;
    for (const b of BLOCKS) {
        for (const f of b.floors) {
            for (const r of f.rooms) {
                const room = roomCode(b.block, f.floor, r.no);
                const roomName = r.label ? `${room} ${r.label}` : r.type === 'corridor' ? room : `${room} ${ROOM_TYPE_LABEL[r.type]}`;
                for (const tpl of ROOMS[r.type]()) {
                    out.push({
                        id: id++, ...tpl, status: false, value: tpl.value ?? 0, minScale: tpl.minScale ?? null, maxScale: tpl.maxScale ?? null, unit: tpl.unit || '',
                        shiftable: Boolean(tpl.shiftable), essential: Boolean(tpl.essential),
                        block: b.block, blockName: b.blockName, floor: f.floor, room, roomType: r.type,
                        name: `${roomName} · ${tpl.name}`,
                        zone: `Block ${b.block} · ${floorLabel(f.floor)} · ${roomName}`,
                    });
                }
            }
        }
        for (const tpl of b.infra) {
            const room = `${b.block}-Utilities`;
            out.push({
                id: id++, ...tpl, status: false, value: tpl.value ?? 0, minScale: tpl.minScale ?? null, maxScale: tpl.maxScale ?? null, unit: tpl.unit || '',
                shiftable: Boolean(tpl.shiftable), essential: Boolean(tpl.essential),
                block: b.block, blockName: b.blockName, floor: 0, room, roomType: 'infra',
                name: `Block ${b.block} ${tpl.name}`, zone: `Block ${b.block} · Utilities`,
            });
        }
    }
    return out;
};

module.exports = { BLOCKS, ROOM_TYPE_LABEL, floorLabel, buildCampusDevices };
