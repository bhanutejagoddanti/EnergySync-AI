const router = require('express').Router();
const { ah } = require('../middleware/http');
const c = require('../controllers/equipmentController');

router.get('/usage/monthly', ah(c.getMonthlyUsage));
router.get('/optimization/recommendations', ah(c.getTariffRecommendations));
router.get('/optimization/savings', ah(c.getSavingsHistory));
router.get('/', ah(c.getEquipment));
router.post('/', ah(c.addEquipment));
router.put('/:id', ah(c.updateEquipment));
router.delete('/:id', ah(c.deleteEquipment));

module.exports = router;
