// ╔══════════════════════════════════════════════════════════════════╗
// ║  KidsStar — Reports API                                          ║
// ║  GET /reports/:kidId — unified timeline + summary                ║
// ║  © 2025 Biswo Thapa · All Rights Reserved                        ║
// ╚══════════════════════════════════════════════════════════════════╝
const express = require('express');
const router  = express.Router();
const db      = require('../db');
const { protect }      = require('../middleware/auth');
const { requirePlan }  = require('../middleware/planCheck');

router.use(protect);

async function getKid(kidId, familyId) {
  return await db.get('SELECT * FROM kids WHERE id=? AND family_id=? AND is_active=1', kidId, familyId);
}

// ── GET /reports/:kidId?from=YYYY-MM-DD&to=YYYY-MM-DD&module=all ──
router.get('/:kidId', async (req, res) => {
  const kid = await getKid(req.params.kidId, req.user.family_id);
  if (!kid) return res.status(404).json({ error:'Child not found' });

  const today = new Date().toISOString().slice(0,10);
  const from  = req.query.from || new Date(Date.now() - 30*86400000).toISOString().slice(0,10);
  const to    = req.query.to   || today;
  const module = req.query.module || 'all';

  const plan = req.subscription?.plan || 'trial';
  const timeline = [];
  let totalPoints = 0, totalSchoolPoints = 0;
  let totalEarned = 0, totalLost = 0;

  // ── Activity logs ─────────────────────────────────────────
  if (module === 'all' || module === 'activities') {
    const logs = await db.all(`
      SELECT l.id, l.kid_id, l.family_id, l.activity_id, l.logged_by, l.date, l.time,
             l.points, l.category, l.note, l.activity_type, l.duration_minutes,
             l.count_value, l.activity_name, l.type, l.created_at,
             a.icon, a.type AS act_type
      FROM activity_logs l
      LEFT JOIN activities a ON l.activity_id = a.id
      WHERE l.kid_id=? AND l.date BETWEEN ? AND ?
      ORDER BY l.date DESC, l.created_at DESC
    `, kid.id, from, to);

    for (const l of logs) {
      const isEarn = l.points > 0;
      if (isEarn) totalEarned += l.points;
      else        totalLost   += Math.abs(l.points);
      totalPoints += l.points;
      timeline.push({
        date:    l.date,
        time:    l.time || l.created_at?.slice(11,16),
        type:    'activity',
        icon:    l.icon || '⭐',
        title:   l.activity_name || 'Activity',
        detail:  l.note || null,
        points:  l.points,
        color:   isEarn ? '#16A34A' : '#EF4444',
        logged_by: l.logged_by,
        category: l.category,
      });
    }
  }

  // ── School points ─────────────────────────────────────────
  if ((module === 'all' || module === 'school') && plan !== 'trial') {
    const school = await db.all(`SELECT * FROM school_points WHERE kid_id=? AND date BETWEEN ? AND ? ORDER BY date DESC`, kid.id, from, to);

    for (const s of school) {
      totalSchoolPoints += s.points || 0;
      timeline.push({
        date:    s.date,
        type:    'school',
        icon:    s.period === 'special_award' ? '🏆' : s.period === 'weekly' ? '🌟' : '📅',
        title:   s.title,
        detail:  s.note || null,
        points:  s.points,
        color:   '#2563EB',
        subject: s.subject,
        period:  s.period,
        logged_by: s.logged_by,
      });
    }
  }

  // ── Baby milestones ───────────────────────────────────────
  if (module === 'all' || module === 'milestones') {
    const milestones = await db.all(`SELECT * FROM baby_milestones WHERE kid_id=? AND date BETWEEN ? AND ? ORDER BY date DESC`, kid.id, from, to);

    for (const m of milestones) {
      timeline.push({
        date:   m.date,
        type:   'milestone',
        icon:   m.icon || '🏆',
        title:  m.milestone_title || 'Milestone',
        detail: m.note,
        color:  '#F97316',
        category: m.category,
      });
    }

    const words = await db.all(`SELECT * FROM first_words WHERE kid_id=? AND date BETWEEN ? AND ? ORDER BY date DESC`, kid.id, from, to);

    for (const w of words) {
      timeline.push({
        date:   w.date,
        type:   'firstword',
        icon:   '💬',
        title:  `First word: "${w.word}"`,
        detail: w.context,
        color:  '#EC4899',
      });
    }
  }

  // ── Special Star logs ─────────────────────────────────────
  if (module === 'all' || module === 'specialstar') {
    const starLogs = await db.all(`SELECT * FROM special_star_logs WHERE kid_id=? AND date BETWEEN ? AND ? ORDER BY date DESC`, kid.id, from, to);

    for (const s of starLogs) {
      if (s.wins) timeline.push({ date:s.date, type:'win', icon:'🌟', title:`Win: ${s.wins}`, detail:s.notes, color:'#16A34A' });
    }

    const therapy = await db.all(`SELECT * FROM special_star_therapy WHERE kid_id=? AND date BETWEEN ? AND ? ORDER BY date DESC`, kid.id, from, to);

    for (const t of therapy) {
      timeline.push({ date:t.date, type:'therapy', icon:'🎯', title:`${t.type||'Therapy'} (${t.duration||0} min)`, detail:t.notes, color:'#0D9488' });
    }
  }

  // ── Vaccinations ──────────────────────────────────────────
  if (module === 'all' || module === 'vaccinations') {
    const vaccs = await db.all(`SELECT * FROM vaccinations WHERE kid_id=? AND date BETWEEN ? AND ? ORDER BY date_given DESC`, kid.id, from, to);

    for (const v of vaccs) {
      timeline.push({ date:v.date_given, type:'vaccination', icon:'💉', title:`Vaccine: ${v.vaccine_name||v.vaccine_id}`, detail:v.notes, color:'#0D9488' });
    }
  }

  // ── Health appointments ───────────────────────────────────
  if (module === 'all' || module === 'health') {
    const appts = await db.all(`SELECT * FROM appointments WHERE kid_id=? AND date BETWEEN ? AND ? ORDER BY date DESC`, kid.id, from, to);

    for (const a of appts) {
      timeline.push({ date:a.date, type:'appointment', icon:'🏥', title:`Appt: ${a.title||a.doctor_name||'Appointment'}`, detail:a.notes, color:'#DC2626' });
    }
  }

  // Sort newest first
  timeline.sort((a,b) => {
    const dc = b.date.localeCompare(a.date);
    return dc !== 0 ? dc : (b.time||'').localeCompare(a.time||'');
  });

  // Parent breakdown
  const actLogs = timeline.filter(t => t.type === 'activity');
  const p1Points = actLogs.filter(l=>l.logged_by==='p1').reduce((s,l)=>s+(l.points||0),0);
  const p2Points = actLogs.filter(l=>l.logged_by==='p2').reduce((s,l)=>s+(l.points||0),0);

  res.json({
    kid: { id:kid.id, name:kid.name, emoji:kid.emoji },
    period: { from, to },
    summary: {
      total_points:       totalPoints,
      total_earned:       totalEarned,
      total_lost:         totalLost,
      total_school_pts:   totalSchoolPoints,
      timeline_count:     timeline.length,
      p1_points:          p1Points,
      p2_points:          p2Points,
    },
    timeline,
  });
});

module.exports = router;

// ── GET /reports/:kidId/activities?from=&to= — direct activity log fetch ──
router.get('/:kidId/activities', async (req, res) => {
  const kid = await getKid(req.params.kidId, req.user.family_id);
  if (!kid) return res.status(404).json({ error:'Child not found' });
  const today = new Date().toISOString().slice(0,10);
  const from  = req.query.from || new Date(Date.now() - 7*86400000).toISOString().slice(0,10);
  const to    = req.query.to   || today;
  const logs  = await db.all(
    'SELECT date, activity_name, category, points, duration_minutes, count_value, time FROM activity_logs WHERE kid_id=? AND date BETWEEN ? AND ? ORDER BY date DESC, time DESC',
    kid.id, from, to
  );
  res.json({ kid: { id: kid.id, name: kid.name }, from, to, logs, total: logs.length });
});
