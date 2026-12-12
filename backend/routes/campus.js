const router = require('express').Router();
const { ah } = require('../middleware/http');
const campus = require('../services/campusService');
const analytics = require('../services/analyticsService');
const { pickRange } = require('../middleware/http');

router.get('/overview', ah(async (req, res) => res.json(await campus.overview())));
router.get('/blocks', ah(async (req, res) => res.json(await analytics.blockBreakdown(pickRange(req.query.range, '30d')))));
router.post('/bulk', ah(async (req, res) => {
    const { filter, ids, action, value, includeEssential, label } = req.body || {};
    res.json(await campus.bulkAction({ filter: { ...(filter || {}), ...(ids?.length ? { ids } : {}) }, action, value, includeEssential, label }));
}));

module.exports = router;
