const express = require('express');
const router  = express.Router();
const { v4: uuidv4 } = require('uuid');
const db      = require('../db');
const { protect }     = require('../middleware/auth');

router.use(protect);

async function getKid(kidId, familyId) {
  return db.prepare(
    'SELECT * FROM kids WHERE id=? AND family_id=? AND is_active=1'
  ).get(kidId, familyId);
}

// GET /screentime/:kidId — get settings + today's logs
router.get('/:kidId', async (req, res) => {
  const kid = await getKid(req.params.kidId, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });

  const today = new Date().toISOString().split('T')[0];

  const settings = db.prepare(
    'SELECT * FROM screen_time_settings WHERE kid_id=?'
  ).get(kid.id);

  const todayLogs = db.prepare(
    'SELECT * FROM screen_time_logs WHERE kid_id=? AND date=? ORDER BY created_at DESC'
  ).all(kid.id, today);

  const todayTotal = todayLogs.reduce((s, l) => s + (l.duration_minutes || 0), 0);

  res.json({
    kid,
    settings: settings || {
      daily_limit_minutes:  120,
      school_day_limit:     60,
      weekend_limit:        180,
    },
    today_logs:   todayLogs,
    today_total:  todayTotal,
    today_date:   today,
  });
});

// GET /screentime/:kidId/history — get logs for a date range
router.get('/:kidId/history', async (req, res) => {
  const kid = await getKid(req.params.kidId, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });

  const days  = parseInt(req.query.days) || 7;
  const start = new Date();
  start.setDate(start.getDate() - (days - 1));
  const startDate = start.toISOString().split('T')[0];

  const logs = await db.all(`
    SELECT date,
      SUM(duration_minutes) as total_minutes,
      COUNT(*) as sessions
    FROM screen_time_logs
    WHERE kid_id=? AND date >= ?
    GROUP BY date
    ORDER BY date ASC
  `, kid.id, startDate);

  res.json({ kid, days, logs, start_date: startDate });
});

// POST /screentime/:kidId/log — log a screen time session
router.post('/:kidId/log', async (req, res) => {
  const kid = await getKid(req.params.kidId, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });

  const { app_name, duration_minutes, category, date } = req.body;

  if (!duration_minutes || duration_minutes < 1) {
    return res.status(400).json({ error: 'Duration in minutes is required' });
  }

  const id      = uuidv4();
  const logDate = date || new Date().toISOString().split('T')[0];

  await db.run(`
    INSERT INTO screen_time_logs
      (id, kid_id, family_id, date, app_name,
       duration_minutes, category, logged_by, created_at)
    VALUES (?,?,?,?,?,?,?,?,datetime('now'))
  `, 
    id, kid.id, req.user.family_id,
    logDate,
    app_name     || 'General',
    duration_minutes,
    category     || 'entertainment',
    req.user.slot || 'p1'
  );

  res.status(201).json({ success: true, id, duration_minutes });
});

// PUT /screentime/:kidId/settings — update screen time limits
router.put('/:kidId/settings', async (req, res) => {
  const kid = await getKid(req.params.kidId, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });

  const {
    daily_limit_minutes,
    school_day_limit,
    weekend_limit,
  } = req.body;

  const existing = db.prepare(
    'SELECT id FROM screen_time_settings WHERE kid_id=?'
  ).get(kid.id);

  if (existing) {
    await db.run(`
      UPDATE screen_time_settings
      SET daily_limit_minutes=?, school_day_limit=?,
          weekend_limit=?, updated_at=datetime('now')
      WHERE kid_id=?
    `, 
      daily_limit_minutes || 120,
      school_day_limit    || 60,
      weekend_limit       || 180,
      kid.id
    );
  } else {
    await db.run(`
      INSERT INTO screen_time_settings
        (id, kid_id, family_id, daily_limit_minutes,
         school_day_limit, weekend_limit, updated_at)
      VALUES (?,?,?,?,?,?,datetime('now'))
    `, 
      uuidv4(), kid.id, req.user.family_id,
      daily_limit_minutes || 120,
      school_day_limit    || 60,
      weekend_limit       || 180
    );
  }

  const settings = db.prepare(
    'SELECT * FROM screen_time_settings WHERE kid_id=?'
  ).get(kid.id);

  res.json({ success: true, settings });
});

// DELETE /screentime/:kidId/log/:logId — delete a log entry
router.delete('/:kidId/log/:logId', async (req, res) => {
  const kid = await getKid(req.params.kidId, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });

  db.prepare(
    'DELETE FROM screen_time_logs WHERE id=? AND kid_id=?'
  ).run(req.params.logId, kid.id);

  res.json({ success: true });
});

module.exports = router;
