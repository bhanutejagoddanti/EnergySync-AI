const Equipment = require('../models/Equipment');
const EquipmentUsage = require('../models/EquipmentUsage');
const EnergyReading = require('../models/EnergyReading');
const { setDeviceState } = require('../services/deviceService');
const { currentWatts } = require('../services/powerModel');
const analytics = require('../services/analyticsService');
const optimizer = require('../services/optimizer');
const { HttpError } = require('../middleware/http');

const withLive = (eq) => ({ ...eq.toObject(), currentWatts: currentWatts(eq) });

// GET /api/equipment
const getEquipment = async (req, res) => {
    const list = await Equipment.find().sort({ id: 1 });
    res.json(list.map(withLive));
};

// PUT /api/equipment/:id
const updateEquipment = async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) throw new HttpError(400, 'Invalid id');
    if (req.body?.schedule?.time && !/^\d{2}:\d{2}$/.test(req.body.schedule.time)) throw new HttpError(400, 'schedule.time must be HH:MM');
    const updated = await setDeviceState(id, req.body || {}, { source: 'user' });
    res.json(withLive(updated));
};

// POST /api/equipment
const addEquipment = async (req, res) => {
    const { name, zone, power, type } = req.body || {};
    if (!name || !zone || !type || !(Number(power) > 0)) throw new HttpError(400, 'name, zone, type and a positive power (W) are required');
    const b = req.body;
    // Campus devices (with a block) get ids >= 1000 so the campus MQTT topics apply
    const campus = Boolean(b.block && b.block !== 'SQ');
    const last = await Equipment.findOne(campus ? { id: { $gte: 1000 } } : { id: { $lt: 1000 } }).sort({ id: -1 });
    const nextId = last ? last.id + 1 : campus ? 1001 : 1;
    const eq = await Equipment.create({
        id: nextId,
        name: String(name).trim(), zone: String(zone).trim(), type, power: Number(power), status: false,
        block: b.block || null, blockName: b.blockName || null, floor: b.floor !== undefined && b.floor !== '' ? Number(b.floor) : null,
        room: b.room || null, roomType: b.roomType || null, category: b.category || null,
        value: req.body.value ?? 0, minScale: req.body.minScale ?? null, maxScale: req.body.maxScale ?? null, unit: req.body.unit || '',
        shiftable: Boolean(req.body.shiftable), essential: Boolean(req.body.essential),
        schedule: req.body.schedule || { enabled: false },
    });
    res.status(201).json(withLive(eq));
};

// DELETE /api/equipment/:id
const deleteEquipment = async (req, res) => {
    const id = Number(req.params.id);
    const eq = await Equipment.findOne({ id });
    if (!eq) throw new HttpError(404, 'Equipment not found');
    await Promise.all([EquipmentUsage.deleteMany({ equipmentId: id }), EnergyReading.deleteMany({ equipmentId: id }), Equipment.deleteOne({ id })]);
    res.json({ message: 'Equipment deleted successfully' });
};

// GET /api/equipment/usage/monthly — month-to-date billing summary
const getMonthlyUsage = async (req, res) => {
    const [devices, s] = await Promise.all([analytics.deviceBreakdown('mtd'), analytics.summary('mtd')]);
    res.json({
        month: s.month.label,
        grandTotalEnergy: s.month.kwh,
        grandTotalCost: s.month.energyCost,
        projectedBill: s.month.projectedBill,
        summaryByEquipment: devices.map((d) => ({ id: d.id, name: d.name, power: d.power, totalHours: d.hours, totalEnergy: d.kwh, totalCost: d.cost })),
    });
};

// Legacy optimisation endpoints (kept for compatibility, backed by the optimiser)
const getTariffRecommendations = async (req, res) => res.json(await optimizer.getRecommendations());

const getSavingsHistory = async (req, res) => {
    const { bills } = await analytics.billing(6);
    res.json(bills.map((b) => ({ month: b.month, current: Math.round(b.total), optimized: Math.round(b.optimizedTotal) })));
};

module.exports = { getEquipment, updateEquipment, addEquipment, getMonthlyUsage, deleteEquipment, getTariffRecommendations, getSavingsHistory };
