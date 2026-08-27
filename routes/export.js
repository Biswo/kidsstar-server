// ╔══════════════════════════════════════════════════════════════════╗
// ║  KidsStar — Export API                                           ║
// ║  Export any module as CSV, JSON or full PDF report data          ║
// ║  GET /export/:kidId/:module?format=csv|json|pdf                  ║
// ║  GET /export/:kidId/all  — full export all modules               ║
// ║  © 2025 Biswo Thapa · All Rights Reserved                        ║
// ╚══════════════════════════════════════════════════════════════════╝
'use strict';
const express = require('express');
const router  = express.Router();
const db      = require('../db');
const { protect }     = require('../middleware/auth');
const { requirePlan } = require('../middleware/planCheck');

router.use(protect, requirePlan('premium'));

async function kid(kidId, familyId) {
  return await db.get('SELECT * FROM kids WHERE id=? AND family_id=? AND is_active=1', kidId, familyId);
}

// ── Helpers ───────────────────────────────────────────────────────

async function toCSV(rows, columns) {
  if (!rows || !rows.length) return columns.join(',') + '\n';
  const header = columns.join(',');
  const lines  = rows.map(async r =>
    columns.map(async c => {
      const v = r[c];
      if (v == null) return '';
      const str = String(v).replace(/"/g, '""');
      return str.includes(',') || str.includes('\n') || str.includes('"') ? `"${str}"` : str;
    }).join(',')
  );
  return [header, ...lines].join('\n');
}

async function moduleData(kidId, familyId) {
  const k = await db.get('SELECT * FROM kids WHERE id=?', kidId);
  const pts = await db.get('SELECT * FROM kid_points WHERE kid_id=?', kidId);

  return {
    kid_profile: {
      data: [k],
      columns: ['id','name','dob','gender','grade','school','emoji','hobbies','created_at'],
      label: 'Child Profile',
    },
    points_summary: {
      data: [pts],
      columns: ['total_points','today_earned','today_lost','streak','p1_today','p2_today'],
      label: 'Points Summary',
    },
    activity_logs: {
      data: await db.all(`
        SELECT l.date, l.time, a.name as activity, a.category, l.points,
               l.logged_by, l.note
        FROM activity_logs l
        LEFT JOIN activities a ON l.activity_id = a.id
        WHERE l.kid_id=? ORDER BY l.date DESC, l.time DESC
      `, kidId),
      columns: ['date','time','activity','category','points','logged_by','note'],
      label: 'Activity Logs',
    },
    school_points: {
      data: await db.all('SELECT title, subject, period, points, date, note, logged_by FROM school_points WHERE kid_id=? ORDER BY date DESC', kidId),
      columns: ['date','title','subject','period','points','logged_by','note'],
      label: 'School Points',
    },
    vaccinations: {
      data: await db.all('SELECT vaccine, dose, date, status, next_due_date, given_by, site, lot_number, notes FROM vaccinations WHERE kid_id=? ORDER BY date DESC', kidId),
      columns: ['date','vaccine','dose','status','next_due_date','given_by','site','lot_number','notes'],
      label: 'Vaccinations',
    },
    appointments: {
      data: await db.all('SELECT title, type, doctor, date, time, location, status, notes FROM appointments WHERE kid_id=? ORDER BY date DESC', kidId),
      columns: ['date','time','title','type','doctor','location','status','notes'],
      label: 'Appointments',
    },
    medications: {
      data: await db.all("SELECT name, type, dosage, frequency, prescribed_by, start_date, end_date, is_active, notes FROM medications WHERE kid_id=? ORDER BY is_active DESC, name", kidId),
      columns: ['name','type','dosage','frequency','prescribed_by','start_date','end_date','is_active','notes'],
      label: 'Medications',
    },
    growth_records: {
      data: await db.all('SELECT date, height_cm, weight_kg, bmi, head_cm, notes FROM growth_records WHERE kid_id=? ORDER BY date DESC', kidId),
      columns: ['date','height_cm','weight_kg','bmi','head_cm','notes'],
      label: 'Growth Records',
    },
    allergies: {
      data: await db.all('SELECT substance, severity, symptoms, action_plan, diagnosed_date, notes FROM allergy_records WHERE kid_id=? ORDER BY severity', kidId),
      columns: ['substance','severity','symptoms','action_plan','diagnosed_date','notes'],
      label: 'Allergies',
    },
    conditions: {
      data: await db.all('SELECT name, diagnosed_date, status, treatment, notes FROM condition_records WHERE kid_id=? ORDER BY status, name', kidId),
      columns: ['name','diagnosed_date','status','treatment','notes'],
      label: 'Medical Conditions',
    },
    medical_history: {
      data: await db.all('SELECT event_type, date, doctor, hospital, notes FROM medical_history_records WHERE kid_id=? ORDER BY date DESC', kidId),
      columns: ['date','event_type','doctor','hospital','notes'],
      label: 'Medical History',
    },
    health_contacts: {
      data: await db.all('SELECT name, type, speciality, clinic, phone, email, address, notes FROM health_contacts WHERE family_id=? ORDER BY type, name', familyId),
      columns: ['name','type','speciality','clinic','phone','email','address','notes'],
      label: 'Health Contacts',
    },
    daily_routine: {
      data: await db.all(`
        SELECT r.date, c.name as routine_item, c.category, r.done, r.completed_time, r.points, r.logged_by
        FROM daily_routine_logs r
        LEFT JOIN custom_routines c ON r.routine_id = c.id
        WHERE r.kid_id=? ORDER BY r.date DESC, r.completed_time
      `, kidId),
      columns: ['date','routine_item','category','done','completed_time','points','logged_by'],
      label: 'Daily Routine Logs',
    },
    baby_milestones: {
      data: await db.all('SELECT milestone_title, date, age_note, note, logged_by FROM baby_milestones WHERE kid_id=? ORDER BY date', kidId),
      columns: ['date','milestone_title','age_note','note','logged_by'],
      label: 'Baby Milestones',
    },
    first_words: {
      data: await db.all('SELECT word, date, note, logged_by FROM first_words WHERE kid_id=? ORDER BY date', kidId),
      columns: ['date','word','note','logged_by'],
      label: 'First Words',
    },
    special_star_logs: {
      data: await db.all(`
        SELECT date, mood, energy_level, meltdowns, had_therapy, therapy_type,
               wins, hard_moments, notes, logged_by
        FROM special_star_logs WHERE kid_id=? ORDER BY date DESC
      `, kidId),
      columns: ['date','mood','energy_level','meltdowns','had_therapy','therapy_type','wins','hard_moments','notes','logged_by'],
      label: 'Special Star Daily Logs',
    },
    special_star_therapy: {
      data: await db.all('SELECT date, type, duration_min, therapist, goals, progress, notes, score FROM special_star_therapy WHERE kid_id=? ORDER BY date DESC', kidId),
      columns: ['date','type','duration_min','therapist','goals','progress','score','notes'],
      label: 'Therapy Sessions',
    },
    screen_time: {
      data: await db.all('SELECT date, app_name, duration_minutes, category, logged_by FROM screen_time_logs WHERE kid_id=? ORDER BY date DESC', kidId),
      columns: ['date','app_name','duration_minutes','category','logged_by'],
      label: 'Screen Time Logs',
    },
    diary_entries: {
      data: await db.all('SELECT date, title, mood, category, content, tags, logged_by FROM diary_entries WHERE kid_id=? ORDER BY date DESC', kidId),
      columns: ['date','title','mood','category','content','tags','logged_by'],
      label: 'Diary Entries',
    },
    diary_contacts: {
      data: await db.all('SELECT name, relationship, phone, email, address, organisation, is_emergency, notes FROM diary_contacts WHERE kid_id=? ORDER BY is_emergency DESC, name', kidId),
      columns: ['name','relationship','phone','email','address','organisation','is_emergency','notes'],
      label: 'Diary Contacts',
    },
    behaviour_profile: {
      data: await db.all('SELECT strengths, challenges, strategies, notes, updated_at FROM kid_behaviour_profiles WHERE kid_id=?', kidId),
      columns: ['strengths','challenges','strategies','notes','updated_at'],
      label: 'Behaviour Profile',
    },
    reward_goals: {
      data: await db.all('SELECT title, description, target_points, current_points, status, reward_type, completed_at, created_by FROM reward_goals WHERE kid_id=? ORDER BY status, title', kidId),
      columns: ['title','description','target_points','current_points','status','reward_type','completed_at','created_by'],
      label: 'Reward Goals',
    },
  };
}

// ── GET /export/:kidId/modules — list available modules ───────────
router.get('/:kidId/modules', async (req, res) => {
  const k = await kid(req.params.kidId, req.user.family_id);
  if (!k) return res.status(404).json({ error: 'Child not found' });
  const modules = Object.entries(moduleData(req.params.kidId, req.user.family_id))
    .map(async ([key, mod]) => ({
      key,
      label: mod.label,
      count: mod.data?.length || 0,
      columns: mod.columns,
    }));
  res.json({ kid: { id:k.id, name:k.name, emoji:k.emoji }, modules });
});

// ── GET /export/:kidId/:module?format=csv|json ─────────────────────
router.get('/:kidId/:module', async (req, res) => {
  const k = await kid(req.params.kidId, req.user.family_id);
  if (!k) return res.status(404).json({ error: 'Child not found' });

  const modules = moduleData(req.params.kidId, req.user.family_id);
  const format  = (req.query.format || 'json').toLowerCase();

  if (req.params.module === 'all') {
    // Full export — all modules
    if (format === 'csv') {
      let output = `KidsStar Family Tracker — Complete Export\n`;
      output += `Child: ${k.name} | Exported: ${new Date().toISOString().slice(0,10)}\n\n`;
      for (const [key, mod] of Object.entries(modules)) {
        if (!mod.data?.length) continue;
        output += `\n==== ${mod.label.toUpperCase()} ====\n`;
        output += toCSV(mod.data, mod.columns);
        output += '\n';
      }
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="kidsstar_${k.name}_complete_${new Date().toISOString().slice(0,10)}.csv"`);
      return res.send(output);
    }

    // JSON full export
    const result = {};
    for (const [key, mod] of Object.entries(modules)) {
      result[key] = { label: mod.label, count: mod.data?.length || 0, data: mod.data };
    }
    return res.json({
      export_info: {
        kid: { id:k.id, name:k.name, emoji:k.emoji, dob:k.dob },
        exported_at: new Date().toISOString(),
        exported_by: req.user.email,
        total_modules: Object.keys(result).length,
        total_records: Object.values(result).reduce((s,m)=>s+m.count,0),
      },
      modules: result,
    });
  }

  // Single module export
  const mod = modules[req.params.module];
  if (!mod) return res.status(404).json({ error: 'Module not found', available: Object.keys(modules) });

  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="kidsstar_${k.name}_${req.params.module}_${new Date().toISOString().slice(0,10)}.csv"`);
    return res.send(toCSV(mod.data, mod.columns));
  }

  // JSON
  res.json({
    module: req.params.module,
    label: mod.label,
    kid: { id:k.id, name:k.name },
    exported_at: new Date().toISOString(),
    count: mod.data?.length || 0,
    columns: mod.columns,
    data: mod.data,
  });
});

module.exports = router;
