// KidsStar — Database Seeds · © 2025 Biswo Thapa
'use strict';
const { v4: uuid } = require('uuid');
const db = require('./index');

const DEFAULT_ACTIVITIES = [
  { name:'Listened Well',       icon:'GB', category:'good_behavior', type:'earn', points:10 },
  { name:'Good Manners',        icon:'GM', category:'good_behavior', type:'earn', points:8  },
  { name:'Helped Someone',      icon:'Hp', category:'good_behavior', type:'earn', points:12 },
  { name:'Homework Done',       icon:'HW', category:'good_behavior', type:'earn', points:20 },
  { name:'Read 20 Mins',        icon:'Rd', category:'good_behavior', type:'earn', points:15 },
  { name:'Slept on Time',       icon:'Sl', category:'good_behavior', type:'earn', points:12 },
  { name:'Said Sorry',          icon:'Sr', category:'good_behavior', type:'earn', points:10 },
  { name:'Tidied Room',         icon:'Tr', category:'good_behavior', type:'earn', points:10 },
  { name:'Lost Temper',         icon:'LT', category:'negative',      type:'lose', points:10 },
  { name:"Didn't Listen",       icon:'DL', category:'negative',      type:'lose', points:8  },
  { name:'Left Mess',           icon:'LM', category:'negative',      type:'lose', points:5  },
  { name:'Rude Words',          icon:'RW', category:'negative',      type:'lose', points:15 },
  { name:'Argued with Sibling', icon:'AS', category:'negative',      type:'lose', points:10 },
  { name:'Ignored Parent',      icon:'IP', category:'negative',      type:'lose', points:12 },
  { name:'Played Outside',      icon:'PO', category:'sports',        type:'earn', points:15 },
  { name:'Sports Practice',     icon:'SP', category:'sports',        type:'earn', points:20 },
  { name:'Tried Best',          icon:'TB', category:'sports',        type:'earn', points:12 },
  { name:'Team Spirit',         icon:'TS', category:'sports',        type:'earn', points:10 },
  { name:'Ate Vegetables',      icon:'AV', category:'health',        type:'earn', points:10 },
  { name:'Drank Water',         icon:'DW', category:'health',        type:'earn', points:8  },
  { name:'Brushed Teeth',       icon:'BT', category:'health',        type:'earn', points:8  },
  { name:'Skipped Meal',        icon:'SM', category:'health',        type:'lose', points:8  },
  { name:'Screen-Free Hour',    icon:'SF', category:'screen_time',   type:'earn', points:15 },
  { name:'Educational Video',   icon:'EV', category:'screen_time',   type:'earn', points:10 },
  { name:'Extra Screen Time',   icon:'ES', category:'screen_time',   type:'lose', points:10 },
  { name:'Sneaky Phone Use',    icon:'SU', category:'screen_time',   type:'lose', points:15 },
  { name:'Helped at Home',      icon:'HH', category:'family',        type:'earn', points:12 },
  { name:'Family Game Time',    icon:'FG', category:'family',        type:'earn', points:10 },
  { name:'Shared Nicely',       icon:'SN', category:'family',        type:'earn', points:10 },
];

async function seedDB() {
  const existing = await db.get('SELECT COUNT(*) as c FROM activities WHERE is_default=1');
  if (existing && existing.c > 0) {
    console.log(`Activities already seeded (${existing.c} default activities).`);
    return;
  }

  const insert = db.prepare(
    'INSERT INTO activities (id, family_id, name, category, type, icon, points, is_default) VALUES (?,NULL,?,?,?,?,?,1)'
  );
  for (const a of DEFAULT_ACTIVITIES) {
    insert.run(uuid(), a.name, a.category, a.type, a.icon, a.points);
  }
  console.log(`Seeded ${DEFAULT_ACTIVITIES.length} default activities.`);
}

module.exports = { seedDB, DEFAULT_ACTIVITIES, seedVaccinationSchedules };

// ── CDC Vaccination Schedule Seeds ───────────────────────────────
async function seedVaccinationSchedules() {
  const db = require('./index');
  const { v4: uuid } = require('uuid');

  const existing = await db.get('SELECT COUNT(*) as c FROM vaccination_schedules');
  if (existing.c > 0) { console.log('Vaccination schedules already seeded.'); return; }

  const schedules = [
    { name: 'Hepatitis B',          short: 'HepB',    doses: 3, ages: '["Birth","1-2 months","6-18 months"]' },
    { name: 'Rotavirus',            short: 'RV',      doses: 3, ages: '["2 months","4 months","6 months"]' },
    { name: 'Diphtheria, Tetanus, Pertussis', short: 'DTaP', doses: 5, ages: '["2 months","4 months","6 months","15-18 months","4-6 years"]' },
    { name: 'Haemophilus influenzae type b', short: 'Hib', doses: 4, ages: '["2 months","4 months","6 months","12-15 months"]' },
    { name: 'Pneumococcal',         short: 'PCV13',   doses: 4, ages: '["2 months","4 months","6 months","12-15 months"]' },
    { name: 'Inactivated Poliovirus', short: 'IPV',   doses: 4, ages: '["2 months","4 months","6-18 months","4-6 years"]' },
    { name: 'Influenza (Flu)',      short: 'Flu',     doses: 1, ages: '["Annually from 6 months"]' },
    { name: 'Measles, Mumps, Rubella', short: 'MMR', doses: 2, ages: '["12-15 months","4-6 years"]' },
    { name: 'Varicella (Chickenpox)', short: 'VAR',  doses: 2, ages: '["12-15 months","4-6 years"]' },
    { name: 'Hepatitis A',          short: 'HepA',   doses: 2, ages: '["12-23 months","6 months later"]' },
    { name: 'Meningococcal',        short: 'MenACWY',doses: 2, ages: '["11-12 years","16 years"]' },
    { name: 'Human Papillomavirus', short: 'HPV',    doses: 2, ages: '["11-12 years","6-12 months later"]' },
    { name: 'COVID-19',             short: 'COVID',  doses: 2, ages: '["6 months+","Per current schedule"]' },
  ];

  const insert = db.prepare('INSERT INTO vaccination_schedules (id, vaccine_name, short_name, doses_required, recommended_ages) VALUES (?,?,?,?,?)');
  const insertMany = db.transaction(items => {
    for (const s of items) insert.run(uuid(), s.name, s.short, s.doses, s.ages);
  });
  insertMany(schedules);
  console.log(`Seeded ${schedules.length} CDC vaccination schedules.`);
}
