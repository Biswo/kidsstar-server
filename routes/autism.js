// ╔══════════════════════════════════════════════════════════════════╗
// ║  KidsStar — My World Tracker (Autism) API Routes                 ║
// ║  Daily logs · Doctors · Therapy sessions                         ║
// ║  © 2025 Biswo Thapa · All Rights Reserved                        ║
// ╚══════════════════════════════════════════════════════════════════╝
const express = require('express');
const router  = express.Router();
const { v4: uuid } = require('uuid');
const db      = require('../db');
const { protect } = require('../middleware/auth');

router.use(protect);

// ── Helper: verify kid belongs to this family ─────────────────────
async function kidOwned(kidId, familyId) {
  const k = await db.get('SELECT id FROM kids WHERE id=? AND family_id=? AND is_active=1', kidId, familyId);
  return !!k;
}

// ══════════════════════════════════════════════════════════════════
// GET /autism/:kidId — full summary (daily logs + doctors + therapy)
// ══════════════════════════════════════════════════════════════════
router.get('/:kidId', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id))
    return res.status(403).json({ error: 'Access denied' });

  const kid = req.params.kidId;

  const daily_logs = db.prepare(
    'SELECT * FROM autism_daily_logs WHERE kid_id=? ORDER BY date DESC LIMIT 90'
  ).all(kid).map(async l => ({
    ...l,
    behaviors:         JSON.parse(l.behaviors         || '{}'),
    skills:            JSON.parse(l.skills             || '{}'),
    meltdown_triggers: JSON.parse(l.meltdown_triggers  || '[]'),
  }));

  const doctors = db.prepare(
    'SELECT * FROM autism_doctors WHERE kid_id=? ORDER BY created_at ASC'
  ).all(kid);

  const therapy_sessions = db.prepare(
    'SELECT * FROM autism_therapy_sessions WHERE kid_id=? ORDER BY date DESC LIMIT 60'
  ).all(kid);

  res.json({ kid_id: kid, daily_logs, doctors, therapy_sessions });
});

// ══════════════════════════════════════════════════════════════════
// POST /autism/:kidId/daily — add a daily log entry
// ══════════════════════════════════════════════════════════════════
router.post('/:kidId/daily', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id))
    return res.status(403).json({ error: 'Access denied' });

  const kid = req.params.kidId;
  const {
    date, mood, behaviors, skills, meltdowns,
    meltdown_triggers, sleep_hours, had_therapy,
    therapy_type, wins, challenges, notes,
  } = req.body;

  if (!date) return res.status(400).json({ error: 'date required' });

  const id  = uuid();
  const now = new Date().toISOString();

  await db.run(`
    INSERT INTO autism_daily_logs
      (id, kid_id, family_id, date, mood, behaviors, skills, meltdowns,
       meltdown_triggers, sleep_hours, had_therapy, therapy_type,
       wins, challenges, notes, logged_by, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, 
    id, kid, req.user.family_id,
    date,
    mood        || 3,
    JSON.stringify(behaviors         || {}),
    JSON.stringify(skills            || {}),
    meltdowns   || 0,
    JSON.stringify(meltdown_triggers || []),
    sleep_hours || null,
    had_therapy ? 1 : 0,
    therapy_type || null,
    wins        || null,
    challenges  || null,
    notes       || null,
    req.user.slot || 'p1',
    now,
  );

  res.status(201).json({ id, date, created_at: now });
});

// ══════════════════════════════════════════════════════════════════
// GET /autism/:kidId/progress — 30-day analytics
// ══════════════════════════════════════════════════════════════════
router.get('/:kidId/progress', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id))
    return res.status(403).json({ error: 'Access denied' });

  const kid = req.params.kidId;
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 30);
  const from = cutoff.toISOString().split('T')[0];

  const logs = db.prepare(
    'SELECT * FROM autism_daily_logs WHERE kid_id=? AND date>=? ORDER BY date ASC'
  ).all(kid, from).map(async l => ({
    ...l,
    behaviors:         JSON.parse(l.behaviors         || '{}'),
    skills:            JSON.parse(l.skills             || '{}'),
    meltdown_triggers: JSON.parse(l.meltdown_triggers  || '[]'),
  }));

  const logs_count = logs.length;
  if (logs_count === 0) {
    return res.json({ logs_count: 0, avg_mood: null, total_meltdowns: 0, skill_averages: {}, behavior_counts: {} });
  }

  // Avg mood
  const avg_mood = (logs.reduce((s, l) => s + (l.mood || 3), 0) / logs_count).toFixed(1);

  // Total meltdowns
  const total_meltdowns = logs.reduce((s, l) => s + (l.meltdowns || 0), 0);

  // Skill averages
  const SKILLS = ['communication','social','behavior','sensory','selfcare','academic','motor','emotional'];
  const skill_averages = {};
  for (const sk of SKILLS) {
    const vals = (await Promise.all(logs.map(async l => l.skills[sk]))).filter(Boolean);
    skill_averages[sk] = vals.length
      ? (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1)
      : null;
  }

  // Behavior frequency counts
  const BEHAVIORS = ['eye_contact','name_response','turn_taking','joint_attention','imitation',
    'pointing','follows_inst','emotional_reg','transitions','new_words','played_with','sensory_ok'];
  const behavior_counts = {};
  for (const bv of BEHAVIORS) {
    behavior_counts[bv] = logs.filter(l => l.behaviors[bv]).length;
  }

  res.json({ logs_count, avg_mood, total_meltdowns, skill_averages, behavior_counts });
});

// ══════════════════════════════════════════════════════════════════
// DOCTORS
// ══════════════════════════════════════════════════════════════════

// GET /autism/:kidId/doctors
router.get('/:kidId/doctors', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id))
    return res.status(403).json({ error: 'Access denied' });

  const doctors = db.prepare(
    'SELECT * FROM autism_doctors WHERE kid_id=? ORDER BY created_at ASC'
  ).all(req.params.kidId);
  res.json({ doctors });
});

// POST /autism/:kidId/doctors
router.post('/:kidId/doctors', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id))
    return res.status(403).json({ error: 'Access denied' });

  const { name, specialty, clinic, phone, email, next_appt, notes } = req.body;
  if (!name) return res.status(400).json({ error: 'name required' });

  const id  = uuid();
  const now = new Date().toISOString();

  await db.run(`
    INSERT INTO autism_doctors
      (id, kid_id, family_id, name, specialty, clinic, phone, email, next_appt, notes, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
  `, id, req.params.kidId, req.user.family_id,
    name, specialty||null, clinic||null, phone||null,
    email||null, next_appt||null, notes||null, now);

  res.status(201).json({ id, name, created_at: now });
});

// PUT /autism/:kidId/doctors/:id
router.put('/:kidId/doctors/:id', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id))
    return res.status(403).json({ error: 'Access denied' });

  const { name, specialty, clinic, phone, email, next_appt, notes } = req.body;
  const existing = await db.get('SELECT id FROM autism_doctors WHERE id=? AND kid_id=?', req.params.id, req.params.kidId);
  if (!existing) return res.status(404).json({ error: 'Not found' });

  await db.run(`
    UPDATE autism_doctors
    SET name=COALESCE(?,name), specialty=COALESCE(?,specialty), clinic=COALESCE(?,clinic),
        phone=COALESCE(?,phone), email=COALESCE(?,email),
        next_appt=COALESCE(?,next_appt), notes=COALESCE(?,notes)
    WHERE id=? AND kid_id=?
  `, name||null, specialty||null, clinic||null, phone||null,
    email||null, next_appt||null, notes||null,
    req.params.id, req.params.kidId);

  res.json({ updated: true });
});

// DELETE /autism/:kidId/doctors/:id
router.delete('/:kidId/doctors/:id', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id))
    return res.status(403).json({ error: 'Access denied' });

  await db.run('DELETE FROM autism_doctors WHERE id=? AND kid_id=?', req.params.id, req.params.kidId);
  res.json({ deleted: true });
});

// ══════════════════════════════════════════════════════════════════
// THERAPY SESSIONS
// ══════════════════════════════════════════════════════════════════

// GET /autism/:kidId/therapy
router.get('/:kidId/therapy', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id))
    return res.status(403).json({ error: 'Access denied' });

  const sessions = db.prepare(
    'SELECT * FROM autism_therapy_sessions WHERE kid_id=? ORDER BY date DESC LIMIT 60'
  ).all(req.params.kidId);
  res.json({ therapy_sessions: sessions });
});

// POST /autism/:kidId/therapy
router.post('/:kidId/therapy', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id))
    return res.status(403).json({ error: 'Access denied' });

  const { date, type, duration, therapist, goals, progress, notes, score } = req.body;
  if (!date) return res.status(400).json({ error: 'date required' });

  const id  = uuid();
  const now = new Date().toISOString();

  await db.run(`
    INSERT INTO autism_therapy_sessions
      (id, kid_id, family_id, date, type, duration_min, therapist,
       goals, progress, notes, score, logged_by, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
  `, 
    id, req.params.kidId, req.user.family_id,
    date, type||'ABA Therapy',
    parseInt(duration) || 60,
    therapist||null, goals||null, progress||null,
    notes||null, score||3,
    req.user.slot || 'p1', now,
  );

  res.status(201).json({ id, date, type, created_at: now });
});

// DELETE /autism/:kidId/therapy/:id
router.delete('/:kidId/therapy/:id', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id))
    return res.status(403).json({ error: 'Access denied' });

  await db.run('DELETE FROM autism_therapy_sessions WHERE id=? AND kid_id=?', req.params.id, req.params.kidId);
  res.json({ deleted: true });
});

module.exports = router;
