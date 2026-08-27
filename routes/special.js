// KidsStar — Baby Milestones + Special Star Tracker Routes
// © 2025 Biswo Thapa · All Rights Reserved
'use strict';
const express  = require('express');
const { v4: uuid } = require('uuid');
const db       = require('../db');
const { protect }   = require('../middleware/auth');
const { requirePlan } = require('../middleware/planCheck');

const router = express.Router();

async function kidOwned(kidId, familyId) {
  return await db.get('SELECT id FROM kids WHERE id=? AND family_id=?', kidId, familyId);
}

// ═══════════════════════════════════════════════════════════════════
//  BABY MILESTONES  (Silver+)
// ═══════════════════════════════════════════════════════════════════

// GET  /milestones/:kidId
router.get('/milestones/:kidId', protect, requirePlan('silver'), async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error:'Access denied' });
  const milestones = await db.all('SELECT * FROM baby_milestones WHERE kid_id=? ORDER BY date ASC', req.params.kidId);
  const words      = await db.all('SELECT * FROM first_words     WHERE kid_id=? ORDER BY date ASC', req.params.kidId);
  res.json({ milestones, first_words: words });
});

// POST /milestones/:kidId  — record a milestone
router.post('/milestones/:kidId', protect, requirePlan('silver'), async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error:'Access denied' });
  const { milestone_id, milestone_title, date, age_note, note } = req.body;
  if (!milestone_id) return res.status(400).json({ error:'milestone_id required' });
  const exists = await db.get('SELECT id FROM baby_milestones WHERE kid_id=? AND milestone_id=?', req.params.kidId, milestone_id);
  if (exists) return res.status(409).json({ error:'Already recorded' });
  const id = uuid();
  await db.run('INSERT INTO baby_milestones (id,kid_id,milestone_id,milestone_title,date,age_note,note,recorded_at,logged_by) VALUES(?,?,?,?,?,?,?,?,?)', id, req.params.kidId, milestone_id, milestone_title||'', date||new Date().toISOString().split('T')[0], age_note||'', note||'', new Date().toISOString(), req.user.slot);
  res.status(201).json(await db.get('SELECT * FROM baby_milestones WHERE id=?', id));
});

// DELETE /milestones/:kidId/:id
router.delete('/milestones/:kidId/:id', protect, requirePlan('silver'), async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error:'Access denied' });
  await db.run('DELETE FROM baby_milestones WHERE id=? AND kid_id=?', req.params.id, req.params.kidId);
  res.json({ deleted: true });
});

// GET  /milestones/:kidId/words
router.get('/milestones/:kidId/words', protect, requirePlan('silver'), async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error:'Access denied' });
  res.json(await db.all('SELECT * FROM first_words WHERE kid_id=? ORDER BY date ASC', req.params.kidId));
});

// POST /milestones/:kidId/words  — record a first word
router.post('/milestones/:kidId/words', protect, requirePlan('silver'), async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error:'Access denied' });
  const { word, icon, color, date, note } = req.body;
  if (!word) return res.status(400).json({ error:'word required' });
  const id = uuid();
  await db.run('INSERT INTO first_words (id,kid_id,word,icon,color,date,note,recorded_at,logged_by) VALUES(?,?,?,?,?,?,?,?,?)', id, req.params.kidId, word.toUpperCase().trim(), icon||'💬', color||'#7C3AED', date||new Date().toISOString().split('T')[0], note||'', new Date().toISOString(), req.user.slot);
  res.status(201).json(await db.get('SELECT * FROM first_words WHERE id=?', id));
});

// DELETE /milestones/:kidId/words/:id
router.delete('/milestones/:kidId/words/:id', protect, requirePlan('silver'), async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error:'Access denied' });
  await db.run('DELETE FROM first_words WHERE id=? AND kid_id=?', req.params.id, req.params.kidId);
  res.json({ deleted: true });
});


// ═══════════════════════════════════════════════════════════════════
//  SPECIAL STAR TRACKER  (Premium only)
// ═══════════════════════════════════════════════════════════════════

// GET  /special-star/:kidId  — full summary (profile + recent logs + doctors + therapy)
router.get('/special-star/:kidId', protect, requirePlan('premium'), async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error:'Access denied' });
  const kid = req.params.kidId;

  const profile  = await db.get('SELECT * FROM special_star_profile WHERE kid_id=?', kid);
  const logs     = await db.all('SELECT * FROM special_star_logs WHERE kid_id=? ORDER BY date DESC LIMIT 60', kid);
  const doctors  = await db.all('SELECT * FROM special_star_doctors WHERE kid_id=? ORDER BY created_at ASC', kid);
  const therapy  = await db.all('SELECT * FROM special_star_therapy WHERE kid_id=? ORDER BY date DESC LIMIT 30', kid);

  const parsedProfile = profile ? {
    joys:            JSON.parse(profile.joys            || '{}'),
    triggers:        JSON.parse(profile.triggers        || '[]'),
    calmStrategies:  JSON.parse(profile.calm_strategies || '[]'),
  } : { joys:{}, triggers:[], calmStrategies:[] };

  const parsedLogs = await Promise.all(logs.map(async l => ({
    ...l,
    skills:    JSON.parse(l.skills    || '{}'),
    triggers:  JSON.parse(l.triggers  || '[]'),
    calm_used: JSON.parse(l.calm_used || '[]'),
  })));

  res.json({ profile: parsedProfile, daily_logs: parsedLogs, doctors, therapy_sessions: therapy });
});

// PUT  /special-star/:kidId/profile  — update joys / triggers / calmStrategies
router.put('/special-star/:kidId/profile', protect, requirePlan('premium'), async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error:'Access denied' });
  const kid = req.params.kidId;
  const { joys, triggers, calmStrategies } = req.body;
  const now = new Date().toISOString();

  const existing = await db.get('SELECT kid_id FROM special_star_profile WHERE kid_id=?', kid);
  if (existing) {
    await db.run('UPDATE special_star_profile SET joys=COALESCE(?,joys), triggers=COALESCE(?,triggers), calm_strategies=COALESCE(?,calm_strategies), updated_at=? WHERE kid_id=?', joys ? JSON.stringify(joys) : null, triggers ? JSON.stringify(triggers) : null, calmStrategies ? JSON.stringify(calmStrategies) : null, now, kid);
  } else {
    await db.run('INSERT INTO special_star_profile (kid_id,joys,triggers,calm_strategies,updated_at) VALUES(?,?,?,?,?)', kid, JSON.stringify(joys||{}), JSON.stringify(triggers||[]), JSON.stringify(calmStrategies||[]), now);
  }
  res.json({ updated: true });
});

// POST /special-star/:kidId/daily  — add a daily log
router.post('/special-star/:kidId/daily', protect, requirePlan('premium'), async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error:'Access denied' });
  const { date, mood, skills, meltdowns, triggers, calm_used, wins, hard_moments, notes, had_therapy, therapy_type,
    focus_mins, focus_sessions, focus_delay_avg, goal_alignment, goals_json } = req.body;
  const id = uuid();
  const todayDate = date || new Date().toISOString().split('T')[0];
  await db.run(`INSERT INTO special_star_logs
    (id,kid_id,date,mood,skills,meltdowns,triggers,calm_used,wins,hard_moments,notes,had_therapy,therapy_type,
     focus_mins,focus_sessions,focus_delay_avg,goal_alignment,goals_json,logged_by,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT (kid_id, date) DO UPDATE SET
      mood            = CASE WHEN EXCLUDED.mood IS NOT NULL AND EXCLUDED.mood != 3 THEN EXCLUDED.mood ELSE special_star_logs.mood END,
      skills          = CASE WHEN EXCLUDED.skills != '{}' THEN EXCLUDED.skills ELSE special_star_logs.skills END,
      meltdowns       = CASE WHEN EXCLUDED.meltdowns > 0 THEN EXCLUDED.meltdowns ELSE special_star_logs.meltdowns END,
      triggers        = CASE WHEN EXCLUDED.triggers != '[]' THEN EXCLUDED.triggers ELSE special_star_logs.triggers END,
      wins            = CASE WHEN EXCLUDED.wins != '' THEN EXCLUDED.wins ELSE special_star_logs.wins END,
      focus_mins      = CASE WHEN EXCLUDED.focus_mins > 0 THEN EXCLUDED.focus_mins ELSE special_star_logs.focus_mins END,
      focus_sessions  = CASE WHEN EXCLUDED.focus_sessions > 0 THEN EXCLUDED.focus_sessions ELSE special_star_logs.focus_sessions END,
      focus_delay_avg = CASE WHEN EXCLUDED.focus_delay_avg > 0 THEN EXCLUDED.focus_delay_avg ELSE special_star_logs.focus_delay_avg END,
      goal_alignment  = CASE WHEN EXCLUDED.goal_alignment IS NOT NULL THEN EXCLUDED.goal_alignment ELSE special_star_logs.goal_alignment END,
      goals_json      = CASE WHEN EXCLUDED.goals_json IS NOT NULL THEN EXCLUDED.goals_json ELSE special_star_logs.goals_json END,
      hard_moments    = CASE WHEN EXCLUDED.hard_moments != '' THEN EXCLUDED.hard_moments ELSE special_star_logs.hard_moments END,
      notes           = CASE WHEN EXCLUDED.notes != '' THEN EXCLUDED.notes ELSE special_star_logs.notes END,
      had_therapy     = CASE WHEN EXCLUDED.had_therapy = 1 THEN 1 ELSE special_star_logs.had_therapy END,
      therapy_type    = CASE WHEN EXCLUDED.therapy_type != '' THEN EXCLUDED.therapy_type ELSE special_star_logs.therapy_type END
  `, id, req.params.kidId, todayDate,
      mood||3, JSON.stringify(skills||{}), meltdowns||0,
      JSON.stringify(triggers||[]), JSON.stringify(calm_used||[]),
      wins||'', hard_moments||'', notes||'',
      had_therapy?1:0, therapy_type||'',
      focus_mins||0, focus_sessions||0, focus_delay_avg||0,
      goal_alignment||null, goals_json||null,
      req.user.slot, new Date().toISOString());
  const row = await db.get('SELECT * FROM special_star_logs WHERE kid_id=? AND date=?', req.params.kidId, todayDate);
  res.status(201).json({ ...row, skills: JSON.parse(row.skills||'{}'), triggers: JSON.parse(row.triggers||'[]'), calm_used: JSON.parse(row.calm_used||'[]') });
});

// GET  /special-star/:kidId/progress  — 30-day analytics
router.get('/special-star/:kidId/progress', protect, requirePlan('premium'), async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error:'Access denied' });
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate()-30);
  const logs = await db.all('SELECT * FROM special_star_logs WHERE kid_id=? AND date>=? ORDER BY date ASC', req.params.kidId, cutoff.toISOString().split('T')[0])
    .map(async l => ({ ...l, skills:JSON.parse(l.skills||'{}'), triggers:JSON.parse(l.triggers||'[]'), calm_used:JSON.parse(l.calm_used||'[]') }));

  const avgMood = logs.length ? (logs.reduce((s,l)=>s+l.mood,0)/logs.length).toFixed(2) : null;
  const SKILL_IDS = ['communication','social','focus','emotional','selfcare','sensory','independence'];
  const skillAvgs = {};
  for (const s of SKILL_IDS) {
    const vals = (await Promise.all(logs.map(async l => l.skills[s]))).filter(Boolean);
    skillAvgs[s] = vals.length ? (vals.reduce((a,b)=>a+b,0)/vals.length).toFixed(2) : null;
  }
  const triggerFreq = {}, calmFreq = {};
  for (const l of logs) {
    for (const t of l.triggers)  triggerFreq[t] = (triggerFreq[t]||0)+1;
    for (const c of l.calm_used) calmFreq[c]    = (calmFreq[c]||0)+1;
  }
  const topTriggers = Object.entries(triggerFreq).sort((a,b)=>b[1]-a[1]).slice(0,5).map(async ([id,count])=>({id,count}));
  const topCalm     = Object.entries(calmFreq).sort((a,b)=>b[1]-a[1]).slice(0,5).map(async ([id,count])=>({id,count}));

  res.json({ period_days:30, logs_count:logs.length, avg_mood:avgMood, skill_averages:skillAvgs, total_meltdowns:logs.reduce((s,l)=>s+(l.meltdowns||0),0), top_triggers:topTriggers, top_calm_strategies:topCalm });
});

// POST /special-star/:kidId/doctors
router.post('/special-star/:kidId/doctors', protect, requirePlan('premium'), async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error:'Access denied' });
  const { name, specialty, clinic, phone, email, next_appt, notes } = req.body;
  if (!name) return res.status(400).json({ error:'name required' });
  const id = uuid();
  await db.run('INSERT INTO special_star_doctors (id,kid_id,family_id,name,specialty,clinic,phone,email,next_appt,notes,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)', id, req.params.kidId, req.user.family_id, name, specialty||'', clinic||'', phone||'', email||'', next_appt||'', notes||'', new Date().toISOString());
  res.status(201).json(await db.get('SELECT * FROM special_star_doctors WHERE id=?', id));
});

// PUT  /special-star/:kidId/doctors/:id
router.put('/special-star/:kidId/doctors/:id', protect, requirePlan('premium'), async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error:'Access denied' });
  const f = req.body;
  await db.run('UPDATE special_star_doctors SET name=COALESCE(?,name),specialty=COALESCE(?,specialty),clinic=COALESCE(?,clinic),phone=COALESCE(?,phone),email=COALESCE(?,email),next_appt=COALESCE(?,next_appt),notes=COALESCE(?,notes) WHERE id=? AND kid_id=?', f.name,f.specialty,f.clinic,f.phone,f.email,f.next_appt,f.notes,req.params.id,req.params.kidId);
  res.json(await db.get('SELECT * FROM special_star_doctors WHERE id=?', req.params.id));
});

// DELETE /special-star/:kidId/doctors/:id
router.delete('/special-star/:kidId/doctors/:id', protect, requirePlan('premium'), async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error:'Access denied' });
  await db.run('DELETE FROM special_star_doctors WHERE id=? AND kid_id=?', req.params.id, req.params.kidId);
  res.json({ deleted:true });
});

// POST /special-star/:kidId/therapy
router.post('/special-star/:kidId/therapy', protect, requirePlan('premium'), async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error:'Access denied' });
  const { date, type, duration, therapist, goals, progress, notes, score } = req.body;
  const id = uuid();
  await db.run('INSERT INTO special_star_therapy (id,kid_id,date,type,duration_min,therapist,goals,progress,notes,score,logged_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', id, req.params.kidId, date||new Date().toISOString().split('T')[0], type||'ABA Therapy', duration||60, therapist||'', goals||'', progress||'', notes||'', score||3, req.user.slot, new Date().toISOString());
  res.status(201).json(await db.get('SELECT * FROM special_star_therapy WHERE id=?', id));
});

// DELETE /special-star/:kidId/therapy/:id
router.delete('/special-star/:kidId/therapy/:id', protect, requirePlan('premium'), async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error:'Access denied' });
  await db.run('DELETE FROM special_star_therapy WHERE id=? AND kid_id=?', req.params.id, req.params.kidId);
  res.json({ deleted:true });
});

module.exports = router;


// ═══════════════════════════════════════════════════════════════════
//  KID BEHAVIOUR PROFILE  (All plans)
// ═══════════════════════════════════════════════════════════════════

// GET  /profile/:kidId
router.get('/profile/:kidId', protect, async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error:'Access denied' });
  const row = await db.get('SELECT * FROM kid_behaviour_profiles WHERE kid_id=?', req.params.kidId);
  if (!row) return res.json({ kid_id: req.params.kidId, sections: {}, general_notes: '' });
  res.json({ ...row, sections: JSON.parse(row.sections || '{}') });
});

// PUT /profile/:kidId — upsert full profile
router.put('/profile/:kidId', protect, async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error:'Access denied' });
  const { sections, general_notes } = req.body;
  const now = new Date().toISOString();
  const exists = await db.get('SELECT kid_id FROM kid_behaviour_profiles WHERE kid_id=?', req.params.kidId);
  if (exists) {
    await db.run('UPDATE kid_behaviour_profiles SET sections=COALESCE(?,sections), general_notes=COALESCE(?,general_notes), updated_at=? WHERE kid_id=?', sections ? JSON.stringify(sections) : null, general_notes ?? null, now, req.params.kidId);
  } else {
    await db.run('INSERT INTO kid_behaviour_profiles (kid_id, sections, general_notes, updated_at) VALUES(?,?,?,?)', req.params.kidId, JSON.stringify(sections || {}), general_notes || '', now);
  }
  res.json({ updated: true });
});


// ═══════════════════════════════════════════════════════════════════
//  UNIFIED DATE-WISE REPORT  (Silver+)
// ═══════════════════════════════════════════════════════════════════

// GET /reports/:kidId?from=YYYY-MM-DD&to=YYYY-MM-DD&module=all
router.get('/reports/:kidId', protect, requirePlan('silver'), async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error:'Access denied' });
  const { from, to, module: mod = 'all' } = req.query;
  if (!from || !to) return res.status(400).json({ error:'from and to dates required (YYYY-MM-DD)' });

  const kid = req.params.kidId;
  const timeline = [];

  if (mod === 'all' || mod === 'activities') {
    const logs = await db.all('SELECT * FROM activity_logs WHERE kid_id=? AND date>=? AND date<=? ORDER BY date DESC', kid, from, to);
    for (const l of logs) timeline.push({ date:l.date, type:'activity', title:`${l.notes||'Activity'} (+${l.points||0} pts)`, points:l.points||0, icon:'⭐' });
  }

  if (mod === 'all' || mod === 'school') {
    const logs = await db.all('SELECT * FROM school_points WHERE kid_id=? AND date>=? AND date<=? ORDER BY date DESC', kid, from, to);
    for (const l of logs) timeline.push({ date:l.date, type:'school', title:`School: ${l.title||'Points'} (+${l.points||0})`, points:l.points||0, icon:'🎓' });
  }

  if (mod === 'all' || mod === 'milestones') {
    const rows = await db.all('SELECT * FROM baby_milestones WHERE kid_id=? AND date>=? AND date<=? ORDER BY date DESC', kid, from, to);
    for (const r of rows) timeline.push({ date:r.date, type:'milestone', title:`Milestone: ${r.milestone_title}`, note:r.note, icon:'🏆' });
    const words = await db.all('SELECT * FROM first_words WHERE kid_id=? AND date>=? AND date<=? ORDER BY date DESC', kid, from, to);
    for (const w of words) timeline.push({ date:w.date, type:'firstword', title:`First word: "${w.word}"`, note:w.note, icon:'💬' });
  }

  if (mod === 'all' || mod === 'specialstar') {
    const plan = await db.get("SELECT plan FROM subscriptions WHERE family_id=? AND status='active'", req.user.family_id);
    if (plan?.plan === 'premium') {
      const logs = await db.all('SELECT * FROM special_star_logs WHERE kid_id=? AND date>=? AND date<=? ORDER BY date DESC', kid, from, to);
      for (const l of logs) {
        if (l.wins) timeline.push({ date:l.date, type:'win', title:`Win: ${l.wins}`, icon:'🌟' });
      }
      const therapy = await db.all('SELECT * FROM special_star_therapy WHERE kid_id=? AND date>=? AND date<=? ORDER BY date DESC', kid, from, to);
      for (const s of therapy) timeline.push({ date:s.date, type:'therapy', title:`${s.type} (${s.duration_min} min)`, icon:'🎯' });
    }
  }

  if (mod === 'all' || mod === 'vaccinations') {
    const rows = await db.all('SELECT * FROM vaccinations WHERE kid_id=? AND date>=? AND date<=? ORDER BY date DESC', kid, from, to);
    for (const r of rows) timeline.push({ date:r.date, type:'vaccination', title:`Vaccine given: ${r.vaccine_name||r.vaccine_id}`, icon:'💉' });
  }

  if (mod === 'all' || mod === 'health') {
    const rows = await db.all('SELECT * FROM appointments WHERE kid_id=? AND date>=? AND date<=? ORDER BY date DESC', kid, from, to);
    for (const r of rows) timeline.push({ date:r.date, type:'appointment', title:`Appt: ${r.title}`, icon:'🏥' });
  }

  timeline.sort((a,b) => b.date.localeCompare(a.date));

  const summary = {
    total_events:    timeline.length,
    activity_points: timeline.filter(e=>e.type==='activity').reduce((s,e)=>s+(e.points||0),0),
    school_points:   timeline.filter(e=>e.type==='school').reduce((s,e)=>s+(e.points||0),0),
    milestones:      timeline.filter(e=>e.type==='milestone').length,
    first_words:     timeline.filter(e=>e.type==='firstword').length,
    wins:            timeline.filter(e=>e.type==='win').length,
    therapy:         timeline.filter(e=>e.type==='therapy').length,
    vaccines_given:  timeline.filter(e=>e.type==='vaccination').length,
    appointments:    timeline.filter(e=>e.type==='appointment').length,
  };

  res.json({ kid_id: kid, from, to, module: mod, summary, timeline });
});
