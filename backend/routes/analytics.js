const router = require('express').Router();
const { ah } = require('../middleware/http');
const c = require('../controllers/analyticsController');

router.get('/summary', ah(c.summary));
router.get('/timeseries', ah(c.timeseries));
router.get('/hourly-profile', ah(c.hourlyProfile));
router.get('/devices', ah(c.devices));
router.get('/billing', ah(c.billing));
router.get('/carbon-stats', ah(c.getCarbonStats));
router.get('/monthly-trend', ah(c.getMonthlyTrend));
router.get('/tariff', c.tariff);
router.get('/export.csv', ah(c.exportCsv));

module.exports = router;
