const router = require('express').Router();
const { ah } = require('../middleware/http');
const c = require('../controllers/optimizerController');

router.get('/recommendations', ah(c.recommendations));
router.post('/apply-all', ah(c.applyAll));
router.post('/apply/:id', ah(c.apply));
router.get('/settings', ah(c.getSettings));
router.put('/settings', ah(c.updateSettings));
router.get('/log', ah(c.log));
router.get('/load', ah(c.load));
router.post('/balance', ah(c.balance));

module.exports = router;
