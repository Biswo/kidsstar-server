// ╔══════════════════════════════════════════════════════════════════╗
// ║  KidsStar — Daily Routine API                                    ║
// ║  CRUD routines · Log completion · Point sync                     ║
// ║  © 2025 Biswo Thapa · All Rights Reserved                        ║
// ╚══════════════════════════════════════════════════════════════════╝
const express = require('express');
const router  = express.Router();
const db      = require('../db');
const { v4: uuid } = require('uuid');
const { requireAuth } = require('../middleware/auth');
router.use(requireAuth);

// ── GET /routine/config — get family's custom routine config ──────
router.get('/config', async (req, res) => {
  const customRoutines = db.prepare(
    'SELECT * FROM custom_routines WHERE family_id=? AND is_active=1 ORDER BY created_at ASC'
  ).all(req.user.familyId);

  const configs = db.prepare(
    'SELECT * FROM routine_configs WHERE family_id=?'
  ).all(req.user.familyId);

  const configMap = {};
  for (const c of configs) configMap[c.routine_id] = JSON.parse(c.overrides || '{}');

  res.json({ custom_routines: customRoutines, config_map: configMap });
});

// ── POST /routine/config/:routineId — update a routine's config ───
router.post('/config/:routineId', async (req, res) => {
  const { routineId } = req.params;
  const overrides = JSON.stringify(req.body);
  try {
    await db.run(`
      INSERT INTO routine_configs (id, family_id, routine_id, overrides, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `, uuid(), req.user.familyId, routineId, overrides, new Date().toISOString());
    res.json({ success:true });
  } catch (e) {
    res.status(500).json({ error:e.message });
  }
});

// ── POST /routine/custom — add custom routine ─────────────────────
router.post('/custom', async (req, res) => {
  const { name, icon, category, type, default_time, points, has_alarm, alarm_time, description } = req.body;
  if (!name) return res.status(400).json({ error:'Name required' });
  const id = uuid();
  await db.run(`
    INSERT INTO custom_routines (id, family_id, name, icon, category, type, default_time, points, has_alarm, alarm_time, description, is_active, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,1,?)
  `, id, req.user.familyId, name, icon||'⭐', category||'morning', type||'earn', default_time||'08:00', points||10, has_alarm?1:0, alarm_time||null, description||null, new Date().toISOString());
  res.status(201).json({ success:true, routine:{ id, name, icon, category, type, default_time, points } });
});

// ── DELETE /routine/custom/:id ────────────────────────────────────
router.delete('/custom/:id', async (req, res) => {
  await db.run('UPDATE custom_routines SET is_active=0 WHERE id=? AND family_id=?', req.params.id, req.user.familyId);
  res.json({ success:true });
});

// ── GET /routine/logs/:kidId?date=YYYY-MM-DD ──────────────────────
router.get('/logs/:kidId', async (req, res) => {
  const date   = req.query.date || new Date().toISOString().slice(0,10);
  const logs   = db.prepare(
    'SELECT * FROM daily_routine_logs WHERE kid_id=? AND date=? ORDER BY completed_time ASC'
  ).all(req.params.kidId, date);
  res.json({ date, logs });
});

// ── POST /routine/logs/:kidId — log a routine completion ──────────
router.post('/logs/:kidId', async (req, res) => {
  const { routine_id, done, date, points, type, note } = req.body;
  const logDate = date || new Date().toISOString().slice(0,10);

  // Upsert
  const existing = await db.get('SELECT id FROM daily_routine_logs WHERE kid_id=? AND routine_id=? AND date=?', req.params.kidId, routine_id, logDate);

  const time = new Date().toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit'});
  if (existing) {
    await db.run('UPDATE daily_routine_logs SET done=?,completed_time=?,points=?,type=?,note=?,logged_by=? WHERE id=?', done?1:0, done?time:null, points||0, type||'earn', note||null, req.user.slot||'p1', existing.id);
  } else {
    await db.run(`INSERT INTO daily_routine_logs (id,kid_id,family_id,routine_id,date,done,completed_time,points,type,note,logged_by,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, uuid(), req.params.kidId, req.user.familyId, routine_id, logDate, done?1:0, done?time:null, points||0, type||'earn', note||null, req.user.slot||'p1', new Date().toISOString());
  }

  // If earned points, also log in activity_logs for full report integration
  if (done && type === 'earn' && points > 0) {
    try {
      await db.run(`INSERT INTO activity_logs (id,kid_id,family_id,activity_id,date,time,points,logged_by,note,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?)`, uuid(), req.params.kidId, req.user.familyId, routine_id, logDate, time, points, req.user.slot||'p1', `Routine: ${note||routine_id}`, new Date().toISOString());
    } catch {}
  }

  res.json({ success:true });
});

// ── GET /routine/report/:kidId?period=daily|weekly|monthly ────────
router.get('/report/:kidId', async (req, res) => {
  const period = req.query.period || 'daily';
  const today  = new Date().toISOString().slice(0,10);
  let from, to = today;

  if (period === 'daily')   from = today;
  else if (period === 'weekly') {
    const d = new Date(); d.setDate(d.getDate()-d.getDay());
    from = d.toISOString().slice(0,10);
  } else {
    from = new Date().toISOString().slice(0,7) + '-01';
  }

  const logs = db.prepare(
    'SELECT * FROM daily_routine_logs WHERE kid_id=? AND date BETWEEN ? AND ?'
  ).all(req.params.kidId, from, to);

  const totalEarned = logs.filter(l=>l.done&&l.type==='earn').reduce((s,l)=>s+(l.points||0),0);
  const totalLost   = logs.filter(l=>l.done&&l.type==='lose').reduce((s,l)=>s+(l.points||0),0);
  const doneCount   = logs.filter(l=>l.done).length;

  // Group by date
  const byDate = {};
  for (const l of logs) {
    if (!byDate[l.date]) byDate[l.date] = { date:l.date, done:0, earned:0, lost:0 };
    if (l.done) {
      byDate[l.date].done++;
      if (l.type==='earn') byDate[l.date].earned += l.points||0;
      else byDate[l.date].lost += l.points||0;
    }
  }

  res.json({
    period, from, to,
    total_done:  doneCount,
    total_earned:totalEarned,
    total_lost:  totalLost,
    net_points:  totalEarned - totalLost,
    by_date:     Object.values(byDate).sort((a,b)=>b.date.localeCompare(a.date)),
  });
});

module.exports = router;
