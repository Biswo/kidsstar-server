// server/routes/sessions.js — Activity Sessions
'use strict';
const express = require('express');
const router = express.Router();
const { Pool } = require('pg');
const { requireAuth } = require('../middleware/auth');
const { scheduleSessionReminders, cancelSessionReminders } = require('../services/activityNotifications');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

// GET /api/sessions
router.get('/', requireAuth, async (req, res) => {
  try {
    const { kid_id } = req.query;
    let rows;
    if (kid_id) {
      rows = await pool.query(
        `SELECT s.*, k.name as kid_name, k.color as kid_color, k.photo_url as kid_photo
         FROM kid_activity_schedule s JOIN kids k ON s.kid_id = k.id
         WHERE s.family_id = $1 AND s.kid_id = $2 AND s.is_active = true
         ORDER BY s.start_time ASC`,
        [req.user.family_id, kid_id]
      );
    } else {
      rows = await pool.query(
        `SELECT s.*, k.name as kid_name, k.color as kid_color, k.photo_url as kid_photo
         FROM kid_activity_schedule s JOIN kids k ON s.kid_id = k.id
         WHERE s.family_id = $1 AND s.is_active = true
         ORDER BY k.name ASC, s.start_time ASC`,
        [req.user.family_id]
      );
    }
    const sessions = rows.rows.map(r => ({
      ...r,
      days: typeof r.days === 'string' ? JSON.parse(r.days) : (r.days || []),
    }));
    res.json({ sessions });
  } catch (err) {
    console.error('[sessions GET]', err.message);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/sessions/today
router.get('/today', requireAuth, async (req, res) => {
  try {
    const dayNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    const today = dayNames[new Date().getDay()];
    const rows = await pool.query(
      `SELECT s.*, k.name as kid_name FROM kid_activity_schedule s
       JOIN kids k ON s.kid_id = k.id
       WHERE s.family_id = $1 AND s.is_active = true AND s.days::jsonb ? $2`,
      [req.user.family_id, today]
    );
    res.json({ sessions: rows.rows, today });
  } catch (err) {
    console.error('[sessions today]', err.message);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/sessions
router.post('/', requireAuth, async (req, res) => {
  try {
    const { kid_id, activity_name, org_name, location, street, city, state, zipcode,
            days, start_time, end_time, color, reminder_enabled, reminder_minutes,
            is_special_event, event_date } = req.body;
    if (!kid_id || !activity_name) return res.status(400).json({ error: 'kid_id and activity_name required' });
    const id = require('crypto').randomUUID();
    await pool.query(
      `INSERT INTO kid_activity_schedule 
        (id, family_id, kid_id, activity_name, org_name, location, street, city, state, zipcode,
         days, start_time, end_time, color, reminder_enabled, reminder_minutes, is_special_event, event_date)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
      [id, req.user.family_id, kid_id, activity_name, org_name||null, location||null,
       street||null, city||null, state||null, zipcode||null,
       JSON.stringify(days||[]), start_time||null, end_time||null,
       color||'#F97316', reminder_enabled?true:false, reminder_minutes||30,
       is_special_event?true:false, event_date||null]
    );
    if (reminder_enabled) scheduleSessionReminders(id, req.user.id).catch(()=>{});
    res.status(201).json({ session: { id, activity_name, days: days||[], start_time, end_time } });
  } catch (err) {
    console.error('[sessions POST]', err.message);
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/sessions/:id
router.put('/:id', requireAuth, async (req, res) => {
  try {
    const { activity_name, org_name, location, street, city, state, zipcode,
            days, start_time, end_time, color, reminder_enabled, reminder_minutes,
            is_special_event, event_date } = req.body;
    const result = await pool.query(
      `UPDATE kid_activity_schedule SET
        activity_name=$1, org_name=$2, location=$3, street=$4, city=$5,
        state=$6, zipcode=$7, days=$8, start_time=$9, end_time=$10,
        color=$11, is_special_event=$12, event_date=$13,
        reminder_enabled=$14, reminder_minutes=$15, updated_at=NOW()
       WHERE id=$16 AND family_id=$17`,
      [activity_name, org_name||null, location||null, street||null, city||null,
       state||null, zipcode||null, JSON.stringify(days||[]), start_time||null, end_time||null,
       color||'#F97316', is_special_event||false, event_date||null,
       reminder_enabled||false, reminder_minutes||30,
       req.params.id, req.user.family_id]
    );
    console.log('[PUT] rowCount:', result.rowCount, 'id:', req.params.id);
    if (reminder_enabled) scheduleSessionReminders(req.params.id, req.user.id).catch(()=>{});
    res.json({ success: true, rowCount: result.rowCount });
  } catch (err) {
    console.error('[sessions PUT error]', err.message);
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/sessions/:id
router.delete('/:id', requireAuth, async (req, res) => {
  try {
    await pool.query(
      'UPDATE kid_activity_schedule SET is_active=false WHERE id=$1 AND family_id=$2',
      [req.params.id, req.user.family_id]
    );
    cancelSessionReminders(req.params.id).catch(()=>{});
    res.json({ success: true });
  } catch (err) {
    console.error('[sessions DELETE]', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
