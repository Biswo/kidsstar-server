'use strict';
const express = require('express');
const router = express.Router();
const { v4: uuid } = require('uuid');
const db = require('../db');
const { protect } = require('../middleware/auth');
router.use(protect);
router.get('/:kidId', async (req, res) => {
  try {
    await db.run('CREATE TABLE IF NOT EXISTS kid_activities (id TEXT PRIMARY KEY, family_id TEXT, kid_id TEXT, activity_name TEXT, activity_type TEXT, days_of_week TEXT, session_time TEXT, duration_minutes INTEGER, venue TEXT, monthly_fee REAL, reminder_enabled INTEGER, reminder_minutes INTEGER, created_at TEXT)', []);
    const rows = await db.all('SELECT * FROM kid_activities WHERE kid_id=? AND family_id=? ORDER BY created_at DESC', req.params.kidId, req.user.family_id);
    res.json(rows);
  } catch(e) { res.status(500).json({ error: e.message }); }
});
module.exports = router;
