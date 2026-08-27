// ╔══════════════════════════════════════════════════════════╗
// ║  KidsStar — Logs Routes                                  ║
// ║  POST /activities/:id/log                                ║
// ║  GET  /logs/:kidId/daily|monthly|eval15|export           ║
// ╚══════════════════════════════════════════════════════════╝
'use strict';
const express = require('express');
const { v4: uuid } = require('uuid');
const db = require('../db');
const { protect } = require('../middleware/auth');
const { requirePlan, attachPlan } = require('../middleware/planCheck');

const router = express.Router();
router.use(protect);

// ── Helper: verify kid belongs to family ──────────────────
async function getKid(kidId, familyId) {
  return await db.get('SELECT id, name FROM kids WHERE id=? AND family_id=? AND is_active=1', kidId, familyId);
}

// ── POST /activities/:id/log ──────────────────────────────
router.post('/activities/:id/log', async (req, res) => {
  const activity = await db.get('SELECT * FROM activities WHERE id=? AND (is_default=1 OR family_id=?)', req.params.id, req.user.family_id);
  if (!activity) return res.status(404).json({ error: 'Activity not found' });

  const { kid_id, note = '', date = new Date().toISOString().slice(0, 10) } = req.body;
  if (!kid_id) return res.status(400).json({ error: 'kid_id required' });

  const kid = await getKid(kid_id, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });

  const logId = uuid();
  const pts   = activity.type === 'lose' ? -activity.points : activity.points;
  const slot  = req.user.slot; // p1 or p2
  const time  = new Date().toISOString();

  await db.run('INSERT INTO activity_logs (id, kid_id, activity_id, logged_by, date, time, points, category, note) VALUES (?,?,?,?,?,?,?,?,?)', logId, kid_id, activity.id, slot, date, time, pts, activity.category, note);

  // Update kid_points — upsert with daily reset
  const today = new Date().toISOString().slice(0, 10);
  const earnAdd = pts > 0 ? pts : 0;
  const loseAdd = pts < 0 ? Math.abs(pts) : 0;
  const p1Add   = slot === 'p1' ? Math.abs(pts) : 0;
  const p2Add   = slot === 'p2' ? Math.abs(pts) : 0;

  try {
    const existing = await db.get('SELECT * FROM kid_points WHERE kid_id=?', kid_id);
    if (existing) {
      // Reset today counters if it's a new day
      const isNewDay = existing.last_activity_date !== today;
      if (isNewDay) {
        await db.run(
          'UPDATE kid_points SET today_earned=0, today_lost=0, p1_today=0, p2_today=0, streak=CASE WHEN last_activity_date=? THEN streak+1 ELSE streak END, last_activity_date=? WHERE kid_id=?',
          [new Date(Date.now()-86400000).toISOString().slice(0,10), today, kid_id]
        );
      }
      await db.run(`UPDATE kid_points SET
        total_points     = GREATEST(0, total_points + ?),
        today_earned     = today_earned + ?,
        today_lost       = today_lost   + ?,
        p1_today         = p1_today     + ?,
        p2_today         = p2_today     + ?,
        last_activity_date = ?,
        updated_at       = NOW()
      WHERE kid_id=?`, pts, earnAdd, loseAdd, p1Add, p2Add, today, kid_id);
    } else {
      // First log for this kid — insert row
      const newTotal = Math.max(0, pts);
      await db.run(
        'INSERT INTO kid_points (id,kid_id,total_points,today_earned,today_lost,streak,last_activity_date,p1_today,p2_today) VALUES (?,?,?,?,?,0,?,?,?)',
        [require('uuid').v4(), kid_id, newTotal, earnAdd, loseAdd, today, p1Add, p2Add]
      );
    }
    // Sync wallet_balance if column exists
    await db.run('UPDATE kid_points SET wallet_balance=GREATEST(0,total_points) WHERE kid_id=? AND wallet_balance IS NOT NULL', kid_id).catch(()=>{});
  } catch(kpErr) {
    console.error('[kid_points update error]', kpErr.message);
  }

  const updated = await db.get('SELECT * FROM kid_points WHERE kid_id=?', kid_id);

  // Sync reward goals with total_points (db.query so errors surface, not silently swallowed)
  const totalPts = Math.max(0, updated?.total_points || 0);
  try {
    await db.query(
      "UPDATE reward_goals SET current_points=GREATEST(0,$1) WHERE kid_id=$2 AND status='active'",
      [totalPts, kid_id]
    );
    await db.query(
      "UPDATE reward_goals SET status='completed', completed_at=NOW() WHERE kid_id=$1 AND status='active' AND current_points >= target_points",
      [kid_id]
    );
    console.log('[Reward sync] kid:', kid_id, 'total_pts:', totalPts);
  } catch(syncErr) {
    console.error('[Reward sync error]', syncErr.message);
  }

  const goals = await db.all("SELECT * FROM reward_goals WHERE kid_id=? AND status='active' ORDER BY target_points ASC", kid_id);
  res.status(201).json({ message: 'Activity logged', log_id: logId, points_delta: pts, updated_totals: updated, active_goals: goals });
});

// ── GET /logs/:kidId/daily ────────────────────────────────
router.get('/:kidId/daily', async (req, res) => {
  const kid = await getKid(req.params.kidId, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });

  const date = req.query.date || new Date().toISOString().slice(0, 10);
  const logs = await db.all(`
    SELECT l.*, a.name as activity_name, a.icon, a.category, a.type
    FROM activity_logs l
    JOIN activities a ON l.activity_id = a.id
    WHERE l.kid_id=? AND l.date=?
    ORDER BY l.time DESC
  `, kid.id, date);

  const summary = {
    total_earned: logs.filter(l => l.points > 0).reduce((s, l) => s + l.points, 0),
    total_lost:   Math.abs(logs.filter(l => l.points < 0).reduce((s, l) => s + l.points, 0)),
    p1_count: logs.filter(l => l.logged_by === 'p1').length,
    p2_count: logs.filter(l => l.logged_by === 'p2').length,
  };
  res.json({ kid, date, logs, summary });
});

// ── GET /logs/:kidId/monthly — Silver+ ───────────────────
router.get('/:kidId/monthly', async (req, res) => {
  const kid = await getKid(req.params.kidId, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });

  const month = req.query.month || new Date().toISOString().slice(0, 7);
  const logs  = await db.all(`
    SELECT l.*, a.name as activity_name, a.category, a.type, a.icon
    FROM activity_logs l
    JOIN activities a ON l.activity_id = a.id
    WHERE l.kid_id=? AND l.date LIKE ?
    ORDER BY l.date DESC
  `, kid.id, `${month}%`);

  // Category breakdown
  const cats = {};
  for (const l of logs) {
    if (!cats[l.category]) cats[l.category] = { earned: 0, lost: 0, count: 0 };
    if (l.points > 0) cats[l.category].earned += l.points;
    else cats[l.category].lost += Math.abs(l.points);
    cats[l.category].count++;
  }

  // Parent comparison
  const p1pts = logs.filter(l => l.logged_by === 'p1').reduce((s, l) => s + Math.abs(l.points), 0);
  const p2pts = logs.filter(l => l.logged_by === 'p2').reduce((s, l) => s + Math.abs(l.points), 0);

  // Daily totals for chart
  const daily = {};
  for (const l of logs) {
    if (!daily[l.date]) daily[l.date] = { earned: 0, lost: 0 };
    if (l.points > 0) daily[l.date].earned += l.points;
    else daily[l.date].lost += Math.abs(l.points);
  }

  res.json({ kid, month, total_logs: logs.length, category_breakdown: cats,
    parent_comparison: { p1: p1pts, p2: p2pts },
    daily_totals: daily, logs });
});

// ── GET /logs/:kidId/eval15 — Silver+ ────────────────────
router.get('/:kidId/eval15', requirePlan('silver'), async (req, res) => {
  const kid = await getKid(req.params.kidId, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });

  const end   = new Date();
  const start = new Date(end - 15 * 86400000);
  const startStr = start.toISOString().slice(0, 10);
  const endStr   = end.toISOString().slice(0, 10);

  const logs = await db.all(`
    SELECT l.*, a.category, a.type FROM activity_logs l
    JOIN activities a ON l.activity_id = a.id
    WHERE l.kid_id=? AND l.date BETWEEN ? AND ?
  `, kid.id, startStr, endStr);

  const totalEarned = logs.filter(l => l.points > 0).reduce((s, l) => s + l.points, 0);
  const totalLost   = Math.abs(logs.filter(l => l.points < 0).reduce((s, l) => s + l.points, 0));
  const netPoints   = totalEarned - totalLost;

  // Days active out of 15
  const activeDays = new Set(logs.map(async l => l.date)).size;
  const consistency = Math.round((activeDays / 15) * 100);

  // Grade
  let grade = 'D';
  if (consistency >= 90) grade = 'A+';
  else if (consistency >= 80) grade = 'A';
  else if (consistency >= 70) grade = 'B';
  else if (consistency >= 60) grade = 'C';

  // Category breakdown
  const cats = {};
  for (const l of logs) {
    if (!cats[l.category]) cats[l.category] = 0;
    cats[l.category] += Math.abs(l.points);
  }

  // Coaching tips (Premium only)
  const tips = [];
  if (req.subscription?.plan === 'premium') {
    if (!cats['Sports'] && !cats['sports'])       tips.push('Try adding some physical activity this week!');
    if ((cats['Screen Time']||0) > (cats['Good Behavior']||0)) tips.push('Screen time is high vs good behavior — try a balance reset.');
    if (activeDays < 10)    tips.push('Aim for daily check-ins — consistency is key to streaks!');
    if (totalLost > totalEarned * 0.3) tips.push('Negative entries are high — focus on positive reinforcement.');
    if (!cats['Family'])    tips.push('Add some family activity time — it builds connection!');
    if (tips.length === 0)  tips.push('Excellent week! Keep the momentum going!');
  }

  // Parent breakdown
  const p1Points = logs.filter(l=>l.logged_by==='p1').reduce((s,l)=>s+Math.abs(l.points),0);
  const p2Points = logs.filter(l=>l.logged_by==='p2').reduce((s,l)=>s+Math.abs(l.points),0);

  // Category array format
  const CAT_META = {
    'Good Behavior':{ icon:'GB', color:'#16A34A' },
    'Negative':      { icon:'Neg', color:'#EF4444' },
    'Sports':        { icon:'Spt', color:'#2563EB' },
    'Health':        { icon:'Hlt', color:'#0D9488' },
    'Screen Time':   { icon:'Scr', color:'#7C3AED' },
    'Family':        { icon:'Fam', color:'#F97316' },
  };
  const categories = Object.entries(cats).map(async ([cat, pts]) => ({
    category: cat, points: pts,
    icon:  CAT_META[cat]?.icon  || 'Act',
    color: CAT_META[cat]?.color || '#6B7280',
  })).sort((a,b) => b.points - a.points);

  res.json({
    kid, period: { start: startStr, end: endStr, days: 15 },
    grade, consistency_pct: consistency, active_days: activeDays,
    total_earned: totalEarned, total_lost: totalLost, net_points: netPoints,
    p1_points: p1Points, p2_points: p2Points,
    categories, coaching_tips: tips,
  });
});

// ── GET /logs/:kidId/export — Premium ────────────────────
router.get('/:kidId/export', requirePlan('premium'), async (req, res) => {
  const kid = await getKid(req.params.kidId, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });

  const format = req.query.format || 'json';
  const logs = await db.all(`
    SELECT l.id, l.date, l.time, l.logged_by, l.points, l.note,
           a.name as activity, a.category, a.type, a.icon
    FROM activity_logs l JOIN activities a ON l.activity_id=a.id
    WHERE l.kid_id=? ORDER BY l.date DESC, l.time DESC
  `, kid.id);

  if (format === 'csv') {
    const header = 'id,date,time,logged_by,points,activity,category,type,note';
    const rows   = logs.map(async l => `${l.id},${l.date},${l.time},${l.logged_by},${l.points},"${l.activity}",${l.category},${l.type},"${l.note}"`);
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="kidsstar_${kid.id}_logs.csv"`);
    return res.send([header, ...rows].join('\n'));
  }

  res.json({ kid, export_date: new Date().toISOString(), total_records: logs.length, logs });
});


// ── GET /logs/sync — resync all kid_points from activity_logs ────────────────
router.get('/sync', async (req, res) => {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const kids  = await db.all('SELECT id,name FROM kids WHERE family_id=? AND is_active=1', req.user.family_id);
    const results = [];

    for (const kid of kids) {
      const logs = await db.all('SELECT points,date FROM activity_logs WHERE kid_id=?', kid.id);
      const earned     = logs.filter(l=>l.points>0).reduce((s,l)=>s+l.points,0);
      const lost       = logs.filter(l=>l.points<0).reduce((s,l)=>s+Math.abs(l.points),0);
      const todayE     = logs.filter(l=>l.date===today&&l.points>0).reduce((s,l)=>s+l.points,0);
      const todayL     = logs.filter(l=>l.date===today&&l.points<0).reduce((s,l)=>s+Math.abs(l.points),0);
      const net        = Math.max(0, earned - lost);
      const lastDate   = logs.reduce((m,l)=>l.date>m?l.date:m, '');

      const existing = await db.get('SELECT id FROM kid_points WHERE kid_id=?', kid.id);
      if (existing) {
        await db.run(
          'UPDATE kid_points SET total_points=?,today_earned=?,today_lost=?,last_activity_date=?,updated_at=NOW() WHERE kid_id=?',
          [net, todayE, todayL, lastDate||today, kid.id]
        );
        // sync wallet_balance if exists
        await db.run('UPDATE kid_points SET wallet_balance=? WHERE kid_id=? AND wallet_balance IS NOT NULL', [net, kid.id]).catch(()=>{});
      } else {
        await db.run(
          'INSERT INTO kid_points (id,kid_id,total_points,today_earned,today_lost,streak,last_activity_date,p1_today,p2_today) VALUES (?,?,?,?,?,0,?,0,0)',
          [require('uuid').v4(), kid.id, net, todayE, todayL, lastDate||today]
        );
      }
      results.push({ name: kid.name, total: net, today: todayE });
    }
    res.json({ synced: results.length, results });
  } catch(err) {
    console.error('[sync error]', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
