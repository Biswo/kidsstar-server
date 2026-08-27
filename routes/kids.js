const { requireConsent } = require('../middleware/requireConsent');
// ╔══════════════════════════════════════════════════════════╗
// ║  KidsStar — Kids Routes                                  ║
// ╚══════════════════════════════════════════════════════════╝
'use strict';
const express = require('express');
const { v4: uuid } = require('uuid');
const db = require('../db');
const { protect } = require('../middleware/auth');
const { checkKidLimit } = require('../middleware/planCheck');

const multer = require("multer");
const cloudinary = require("cloudinary").v2;
cloudinary.config({ cloud_name: process.env.CLOUDINARY_CLOUD_NAME, api_key: process.env.CLOUDINARY_API_KEY, api_secret: process.env.CLOUDINARY_API_SECRET });
const fs = require("fs");
const pathMod = require("path");
const upload = multer({ storage: multer.memoryStorage(), limits:{ fileSize: 5*1024*1024 } });
const router = express.Router();
router.use(protect);

const LEVELS = [
  { name: 'Beginner',  min: 0,    symbol: '◎', colors: ['#6B7280','#4B5563'] },
  { name: 'Explorer',  min: 50,   symbol: '◈', colors: ['#0EA5E9','#0284C7'] },
  { name: 'Achiever',  min: 150,  symbol: '★', colors: ['#059669','#047857'] },
  { name: 'Champion',  min: 350,  symbol: '✦', colors: ['#F59E0B','#D97706'] },
  { name: 'Hero',      min: 700,  symbol: '◉', colors: ['#FF6B35','#E55A2B'] },
  { name: 'Legend',    min: 1200, symbol: '◆', colors: ['#7B2FBE','#6D28D9'] },
];

async function getLevel(pts) {
  let level = LEVELS[0];
  for (const l of LEVELS) { if (pts >= l.min) level = l; }
  return level;
}

// GET /kids
router.get('/', async (req, res) => {
  const today = new Date().toISOString().slice(0, 10);
  const kids = await db.all('SELECT * FROM kids WHERE family_id=? AND is_active=1 ORDER BY created_at', req.user.family_id);
  const result = await Promise.all(kids.map(async k => {
    let pts = await db.get('SELECT * FROM kid_points WHERE kid_id=?', k.id);
    if (pts) {
      // Auto-reset today_earned if last activity was not today
      if (pts.last_activity_date && pts.last_activity_date !== today) {
        await db.run(
          'UPDATE kid_points SET today_earned=0, today_lost=0, p1_today=0, p2_today=0 WHERE kid_id=?',
          k.id
        );
        pts = { ...pts, today_earned: 0, today_lost: 0, p1_today: 0, p2_today: 0 };
      }
    }
    // Normalize field names: total_points→total, today_earned→todayEarned
    const normalized = pts ? {
      total:       pts.total_points  || 0,
      todayEarned: pts.today_earned  || 0,
      todayLost:   pts.today_lost    || 0,
      streak:      pts.streak        || 0,
      p1_today:    pts.p1_today      || 0,
      p2_today:    pts.p2_today      || 0,
      // Keep originals for backward compat
      total_points:  pts.total_points || 0,
      today_earned:  pts.today_earned || 0,
      wallet_balance: pts.wallet_balance || pts.total_points || 0,
    } : { total:0, todayEarned:0, todayLost:0, streak:0, p1_today:0, p2_today:0, total_points:0, today_earned:0 };
    return { ...k, points: normalized, level: getLevel(normalized.total) };
  }));
  res.json({ kids: result });
});

// POST /kids
router.post('/', checkKidLimit, async (req, res) => {
  const { name, dob, gender, grade, school, emoji = 'default', hobbies = '', medical_notes = '', is_special_needs = 0, special_needs_type = '', blood_type = null, allergies = '', autism_tracker = 0, delay_tracker = 0 } = req.body;
  if (!name) return res.status(400).json({ error: 'name required' });
  const kidId = uuid();
  const now = new Date().toISOString();
  try { await db.run('INSERT INTO kids (id, family_id, name, dob, gender, grade, school, emoji, hobbies, medical_notes, is_special_needs, special_needs_type, blood_type, allergies, autism_tracker, delay_tracker, is_active, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)', kidId, req.user.family_id, name, dob||null, gender||null, grade||null, school||null, emoji, hobbies, medical_notes, is_special_needs?1:0, special_needs_type||null, blood_type, allergies, autism_tracker?1:0, delay_tracker?1:0, now);
  } catch(insertErr) { console.error('INSERT ERROR:', insertErr); return res.status(500).json({ error: insertErr.message }); }
  await db.run('INSERT INTO kid_points (id, kid_id, total_points, today_earned, today_lost, streak, p1_today, p2_today) VALUES (?,?,0,0,0,0,0,0)', uuid(), kidId);
  const level = await getLevel(0);
  res.status(201).json({ message: 'Child added successfully', kid: { id: kidId, family_id: req.user.family_id, name, dob: dob||null, gender: gender||null, grade: grade||null, school: school||null, emoji, hobbies, medical_notes, is_special_needs: is_special_needs?1:0, special_needs_type: special_needs_type||null, blood_type, allergies, autism_tracker: autism_tracker?1:0, delay_tracker: delay_tracker?1:0, is_active: 1, created_at: now, level } });
});

// GET /kids/:id
router.get('/:id', async (req, res) => {
  const kid = await db.get('SELECT * FROM kids WHERE id=? AND family_id=? AND is_active=1', req.params.id, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });
  const { medical_notes, ...safe } = kid;
  const pts = await db.get('SELECT * FROM kid_points WHERE kid_id=?', kid.id);
  res.json({ kid: { ...safe, points: pts, level: getLevel(pts?.total_points || 0) } });
});

// PUT /kids/:id
router.put('/:id', async (req, res) => {
  const kid = await db.get('SELECT id FROM kids WHERE id=? AND family_id=?', req.params.id, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });
  const { name, dob, gender, grade, school, emoji, hobbies, medical_notes, is_special_needs, special_needs_type } = req.body;
  const { blood_type, allergies, selected_avatar, autism_tracker, delay_tracker } = req.body;
  await db.run(
    `UPDATE kids SET
      name=COALESCE(?,name), dob=COALESCE(?,dob), gender=COALESCE(?,gender),
      grade=COALESCE(?,grade), school=COALESCE(?,school), emoji=COALESCE(?,emoji),
      hobbies=COALESCE(?,hobbies), medical_notes=COALESCE(?,medical_notes),
      is_special_needs=COALESCE(?,is_special_needs), special_needs_type=COALESCE(?,special_needs_type),
      blood_type=COALESCE(?,blood_type), allergies=COALESCE(?,allergies),
      autism_tracker=COALESCE(?,autism_tracker), delay_tracker=COALESCE(?,delay_tracker)
    WHERE id=?`,
    name||null, dob||null, gender||null, grade||null, school||null, emoji||null,
    hobbies||null, medical_notes||null,
    is_special_needs!==undefined ? is_special_needs : null, special_needs_type||null,
    blood_type||null, allergies||null,
    autism_tracker!==undefined ? (autism_tracker?1:0) : null,
    delay_tracker!==undefined  ? (delay_tracker?1:0)  : null,
    req.params.id
  );
  res.json({ message: 'Child updated successfully' });
});

// DELETE /kids/:id (soft)
router.delete('/:id', async (req, res) => {
  const kid = await db.get('SELECT id FROM kids WHERE id=? AND family_id=?', req.params.id, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });
  await db.run('UPDATE kids SET is_active=0 WHERE id=?', req.params.id);
  res.json({ message: 'Child removed. All history preserved.' });
});

// GET /kids/:id/points
router.get('/:id/points', async (req, res) => {
  const kid = await db.get('SELECT id, name, emoji FROM kids WHERE id=? AND family_id=? AND is_active=1', req.params.id, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });
  const pts = await db.get('SELECT * FROM kid_points WHERE kid_id=?', kid.id);
  res.json({ kid, points: pts, level: getLevel(pts?.total_points || 0) });
});


// POST /kids/:id/photo — Cloudinary upload
router.post('/:id/photo', upload.single('photo'), async (req, res) => {
  try {
    const kid = await db.get('SELECT id FROM kids WHERE id=? AND family_id=?', req.params.id, req.user.family_id);
    if (!kid) return res.status(404).json({ error: 'Child not found' });
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const result = await new Promise((resolve, reject) => {
      cloudinary.uploader.upload_stream(
        { folder: 'zobbykids/kids', public_id: 'kid_' + req.params.id, overwrite: true, resource_type: 'image' },
        (error, result) => error ? reject(error) : resolve(result)
      ).end(req.file.buffer);
    });
    await db.run('UPDATE kids SET photo_url=? WHERE id=?', result.secure_url, req.params.id);
    res.json({ success: true, photo_url: result.secure_url });
  } catch (err) {
    console.error('Photo upload error:', err);
    res.status(500).json({ error: 'Upload failed: ' + err.message });
  }
});

module.exports = router;
