// ╔══════════════════════════════════════════════════════════════╗
// ║  KidsStar — Activities Routes v2.0                            ║
// ║  Supports: enabled toggle, kid-specific, icon_name, duration  ║
// ╚══════════════════════════════════════════════════════════════╝
'use strict';
const express = require('express');
const { v4: uuid } = require('uuid');
const db = require('../db');
const { protect } = require('../middleware/auth');
const { requirePlan } = require('../middleware/planCheck');

const router = express.Router();
router.use(protect);

// ── GET /activities ───────────────────────────────────────────────────────────
// Returns default activities + family custom activities
// Optional: ?kid_id=xxx to include kid-specific activities
// Optional: ?include_disabled=1 to include disabled activities (admin/manage screen)
router.get('/', async (req, res) => {
  const { kid_id, include_disabled } = req.query;
  const showAll = include_disabled === '1';

  let query = `
    SELECT *
    FROM activities
    WHERE (is_default=1 OR family_id=?)
    AND (kid_id IS NULL OR kid_id=?)
    ${showAll ? '' : 'AND enabled=1'}
    ORDER BY is_default DESC, category ASC, name ASC
  `;

  const activities = await db.all(query, req.user.family_id, kid_id || null);
  res.json({ activities });
});

// ── PATCH /activities/:id/toggle ──────────────────────────────────────────────
// Enable or disable an activity (admin + premium parents)
router.patch('/:id/toggle', async (req, res) => {
  const act = await db.get('SELECT * FROM activities WHERE id=?', req.params.id);
  if (!act) return res.status(404).json({ error: 'Activity not found' });

  // Only allow toggling own family custom activities or if admin
  const isAdmin = req.user.email === 'thapa.biswo@gmail.com';
  if (!isAdmin && act.family_id && act.family_id !== req.user.family_id) {
    return res.status(403).json({ error: 'Access denied' });
  }

  // For default activities, create a family-level override
  if (act.is_default && !isAdmin) {
    // Check if override already exists
    const existing = await db.get(
      'SELECT * FROM activity_overrides WHERE activity_id=? AND family_id=?',
      req.params.id, req.user.family_id
    ).catch(() => null);

    if (existing) {
      const newEnabled = existing.enabled ? 0 : 1;
      await db.run(
        'UPDATE activity_overrides SET enabled=? WHERE activity_id=? AND family_id=?',
        newEnabled, req.params.id, req.user.family_id
      ).catch(async () => {
        // Table might not exist yet — fall through to direct update
        await db.run('UPDATE activities SET enabled=? WHERE id=?', act.enabled ? 0 : 1, req.params.id);
      });
      return res.json({ id: req.params.id, enabled: newEnabled });
    }
  }

  // Direct toggle on the activity
  const newEnabled = act.enabled ? 0 : 1;
  await db.run('UPDATE activities SET enabled=? WHERE id=?', newEnabled, req.params.id);
  res.json({ id: req.params.id, enabled: newEnabled, name: act.name });
});

// ── POST /activities — custom activity (Silver+) ──────────────────────────────
router.post('/', requirePlan('silver'), async (req, res) => {
  const { name, category, type, icon, icon_name, points, kid_id, needs_duration } = req.body;
  if (!name || !category || !type || points === undefined)
    return res.status(400).json({ error: 'name, category, type, points required' });
  if (!['good_behavior','negative','sports','health','screen_time','family'].includes(category))
    return res.status(400).json({ error: 'Invalid category' });
  if (!['earn','lose'].includes(type))
    return res.status(400).json({ error: 'type must be earn or lose' });

  // Screen Time custom activities require premium
  if (category === 'screen_time') {
    const plan = req.user.plan;
    if (!['premium','gold'].includes(plan)) {
      return res.status(403).json({ error: 'Screen Time activities require Premium plan' });
    }
  }

  const id = uuid();
  const dur = needs_duration !== undefined ? needs_duration : (category === 'screen_time' || category === 'sports' ? 1 : 0);
  const iconName = icon_name || (category === 'screen_time' ? 'act-screen' : 'act-log');

  await db.run(
    `INSERT INTO activities
      (id, family_id, kid_id, name, category, type, icon, icon_name, points, is_default, needs_duration, enabled)
     VALUES (?,?,?,?,?,?,?,?,?,0,?,1)`,
    id, req.user.family_id, kid_id || null, name, category, type,
    icon || 'CU', iconName, Math.abs(Number(points)), dur
  );

  const activity = await db.get('SELECT * FROM activities WHERE id=?', id);
  res.status(201).json({ message: 'Custom activity created', activity });
});

// ── PUT /activities/:id — update activity (admin can edit defaults, parents edit custom only)
router.put('/:id', async (req, res) => {
  const isAdmin = req.user.email === 'thapa.biswo@gmail.com' || req.user.role === 'superadmin';
  const act = isAdmin
    ? await db.get('SELECT * FROM activities WHERE id=?', req.params.id)
    : await db.get('SELECT * FROM activities WHERE id=? AND family_id=? AND is_default=0', req.params.id, req.user.family_id);
  if (!act) return res.status(404).json({ error: 'Activity not found or access denied' });

  const { name, category, type, icon, icon_name, points, enabled, needs_duration } = req.body;
  await db.run(
    `UPDATE activities SET
      name=COALESCE(?,name), category=COALESCE(?,category),
      type=COALESCE(?,type), icon=COALESCE(?,icon),
      icon_name=COALESCE(?,icon_name), points=COALESCE(?,points),
      enabled=COALESCE(?,enabled), needs_duration=COALESCE(?,needs_duration),
      activity_type=COALESCE(?,activity_type)
     WHERE id=?`,
    name, category, type, icon, icon_name, points ? Math.abs(Number(points)) : null,
    enabled, needs_duration, req.body.activity_type, req.params.id
  );
  res.json({ activity: await db.get('SELECT * FROM activities WHERE id=?', req.params.id) });
});

// ── DELETE /activities/:id ────────────────────────────────────────────────────
router.delete('/:id', async (req, res) => {
  const act = await db.get(
    'SELECT * FROM activities WHERE id=? AND family_id=? AND is_default=0',
    req.params.id, req.user.family_id
  );
  if (!act) return res.status(404).json({ error: 'Custom activity not found' });
  await db.run('DELETE FROM activities WHERE id=?', req.params.id);
  res.json({ message: 'Activity deleted' });
});

// ── POST /activities/:id/log ──────────────────────────────────────────────────
router.post('/:id/log', async (req, res) => {
  const { kid_id, note, logged_by, duration_minutes, count_value } = req.body;
  const date = (req.body.date || new Date().toISOString()).split('T')[0];
  if (!kid_id || !date) return res.status(400).json({ error: 'kid_id and date required' });

  const activity = await db.get('SELECT * FROM activities WHERE id=?', req.params.id);
  if (!activity) return res.status(404).json({ error: 'Activity not found' });
  if (!activity.enabled) return res.status(400).json({ error: 'Activity is disabled' });

  const pts = (activity.type === 'lose' || activity.type === 'negative')
    ? -Math.abs(activity.points)
    : Math.abs(activity.points);
  const slot = logged_by || req.user.slot || 'p1';
  const logId = uuid();

  await db.run(
    `INSERT INTO activity_logs
      (id,kid_id,family_id,activity_id,activity_name,category,type,points,date,time,note,logged_by,duration_minutes,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    logId, kid_id, req.user.family_id, req.params.id,
    activity.name, activity.category, activity.type, pts,
    date, new Date().toTimeString().slice(0,5),
    note || '', slot,
    activity.needs_duration ? (duration_minutes || 0) : 0,
    new Date().toISOString()
  );

  // Update kid_points
  const p = await db.get('SELECT * FROM kid_points WHERE kid_id=?', kid_id);
  if (p) {
    const earnAdd = pts > 0 ? pts : 0;
    const loseAdd = pts < 0 ? Math.abs(pts) : 0;
    await db.run(
      `UPDATE kid_points SET
        total_points = MAX(0, total_points + ?),
        today_earned = today_earned + ?,
        today_lost   = today_lost   + ?,
        p1_today = p1_today + ?,
        p2_today = p2_today + ?
       WHERE kid_id=?`,
      pts, earnAdd, loseAdd,
      slot === 'p1' ? Math.abs(pts) : 0,
      slot === 'p2' ? Math.abs(pts) : 0,
      kid_id
    );
  } else {
    await db.run(
      'INSERT INTO kid_points (kid_id,total_points,today_earned,today_lost,streak,p1_today,p2_today) VALUES (?,GREATEST(0,?),?,?,0,?,?)',
      kid_id, pts, pts>0?pts:0, pts<0?Math.abs(pts):0,
      slot==='p1'?Math.abs(pts):0, slot==='p2'?Math.abs(pts):0
    );
  }

  // Sync reward goals
  try {
    const updated = await db.get('SELECT total_points FROM kid_points WHERE kid_id=?', kid_id);
    const totalPts = Math.max(0, updated?.total_points || 0);
    await db.query(
      "UPDATE reward_goals SET current_points=GREATEST(0,$1) WHERE kid_id=$2 AND status='active'",
      [totalPts, kid_id]
    );
    await db.query(
      "UPDATE reward_goals SET status='completed', completed_at=NOW() WHERE kid_id=$1 AND status='active' AND current_points >= target_points",
      [kid_id]
    );
  } catch(e) { console.error('[Reward sync error]', e.message); }

  const updatedPts = await db.get('SELECT * FROM kid_points WHERE kid_id=?', kid_id);
  const log = await db.get('SELECT * FROM activity_logs WHERE id=?', logId);
  res.status(201).json({ log, points_delta: pts, updated_totals: updatedPts });
});

// ── GET /activities/:kidId/daily ──────────────────────────────────────────────
router.get('/:kidId/daily', async (req, res) => {
  const { date } = req.query;
  const logs = await db.all(
    `SELECT al.*, a.icon_name, a.needs_duration, a.category
     FROM activity_logs al
     LEFT JOIN activities a ON al.activity_id = a.id
     WHERE al.kid_id=? AND al.date=?
     ORDER BY al.created_at DESC`,
    req.params.kidId, date || new Date().toISOString().split('T')[0]
  );
  res.json({ logs });
});

// ── GET /activities/logs/:kidId/daily ─────────────────────────────────────────
router.get('/logs/:kidId/daily', async (req, res) => {
  const { date } = req.query;
  const logs = await db.all(
    `SELECT al.*, a.icon_name, a.needs_duration
     FROM activity_logs al
     LEFT JOIN activities a ON al.activity_id = a.id
     WHERE al.kid_id=? AND al.date=?
     ORDER BY al.created_at DESC`,
    req.params.kidId, date || new Date().toISOString().split('T')[0]
  );
  res.json({ logs });
});

// ── POST /activities/reseed — admin only ──────────────────────────────────────
router.post('/reseed', async (req, res) => {
  if (req.user.email !== 'thapa.biswo@gmail.com')
    return res.status(403).json({ error: 'Admin only' });
  const acts = [
    { name:'Listened Well',       cat:'good_behavior', type:'earn', pts:10, icon:'act-kind-act',      dur:0 },
    { name:'Good Manners',        cat:'good_behavior', type:'earn', pts:8,  icon:'act-kind-act',      dur:0 },
    { name:'Helped Someone',      cat:'good_behavior', type:'earn', pts:12, icon:'act-kind-act',      dur:0 },
    { name:'Homework Done',       cat:'good_behavior', type:'earn', pts:20, icon:'act-homework',      dur:0 },
    { name:'Read 20 Mins',        cat:'good_behavior', type:'earn', pts:15, icon:'act-reading',       dur:0 },
    { name:'Slept on Time',       cat:'good_behavior', type:'earn', pts:12, icon:'act-morning-routine',dur:0 },
    { name:'Said Sorry',          cat:'good_behavior', type:'earn', pts:10, icon:'act-kind-act',      dur:0 },
    { name:'Tidied Room',         cat:'good_behavior', type:'earn', pts:10, icon:'act-morning-routine',dur:0 },
    { name:'Tried Best',          cat:'good_behavior', type:'earn', pts:12, icon:'act-school-work',   dur:0 },
    { name:'Lost Temper',         cat:'negative',      type:'lose', pts:10, icon:'act-tantrum',       dur:0 },
    { name:"Didn't Listen",       cat:'negative',      type:'lose', pts:8,  icon:'act-backchat',      dur:0 },
    { name:'Left Mess',           cat:'negative',      type:'lose', pts:5,  icon:'act-bedtime',       dur:0 },
    { name:'Rude Words',          cat:'negative',      type:'lose', pts:15, icon:'act-backchat',      dur:0 },
    { name:'Argued with Sibling', cat:'negative',      type:'lose', pts:10, icon:'act-backchat',      dur:0 },
    { name:'Ignored Parent',      cat:'negative',      type:'lose', pts:12, icon:'act-backchat',      dur:0 },
    { name:'Played Outside',      cat:'sports',        type:'earn', pts:15, icon:'act-outdoor',       dur:1 },
    { name:'Sports Practice',     cat:'sports',        type:'earn', pts:20, icon:'act-exercise',      dur:1 },
    { name:'Team Spirit',         cat:'sports',        type:'earn', pts:10, icon:'act-football',      dur:1 },
    { name:'Ate Vegetables',      cat:'health',        type:'earn', pts:10, icon:'act-ate-well',      dur:0 },
    { name:'Drank Water',         cat:'health',        type:'earn', pts:8,  icon:'act-ate-well',      dur:0 },
    { name:'Brushed Teeth',       cat:'health',        type:'earn', pts:8,  icon:'act-ate-well',      dur:0 },
    { name:'Skipped Meal',        cat:'health',        type:'lose', pts:8,  icon:'act-bedtime',       dur:0 },
    { name:'Screen-Free Hour',    cat:'screen_time',   type:'earn', pts:15, icon:'act-creative',      dur:1 },
    { name:'Educational Video',   cat:'screen_time',   type:'earn', pts:10, icon:'act-school-work',   dur:1 },
    { name:'Extra Screen Time',   cat:'screen_time',   type:'lose', pts:10, icon:'act-screen',        dur:1 },
    { name:'Sneaky Phone Use',    cat:'screen_time',   type:'lose', pts:15, icon:'act-screen',        dur:1 },
    { name:'Helped at Home',      cat:'family',        type:'earn', pts:12, icon:'act-helped-home',   dur:0 },
    { name:'Family Game Time',    cat:'family',        type:'earn', pts:10, icon:'act-helped-home',   dur:0 },
    { name:'Shared Nicely',       cat:'family',        type:'earn', pts:10, icon:'act-kind-act',      dur:0 },
  ];
  await db.run('DELETE FROM activities WHERE is_default=1');
  for (const a of acts) {
    await db.run(
      'INSERT INTO activities (id,family_id,name,category,type,icon,icon_name,points,is_default,needs_duration,enabled) VALUES (?,NULL,?,?,?,?,?,?,1,?,1)',
      uuid(), a.name, a.cat, a.type, a.icon.slice(0,2).toUpperCase(), a.icon, a.pts, a.dur
    );
  }
  res.json({ message: 'Reseeded with icon_name + needs_duration', count: acts.length });
});

module.exports = router;
