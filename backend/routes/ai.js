const router = require('express').Router();
const { ah } = require('../middleware/http');
const c = require('../controllers/aiController');

router.post('/chat', ah(c.chat));
router.get('/insight', ah(c.insight));
router.post('/advice', ah(c.advice));

module.exports = router;
