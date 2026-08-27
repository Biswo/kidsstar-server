// ╔══════════════════════════════════════════════════════════╗
// ║  KidsStar — School Points Routes                         ║
// ╚══════════════════════════════════════════════════════════╝
'use strict';
const express = require('express');
const { v4: uuid } = require('uuid');
const db = require('../db');
const { protect } = require('../middleware/auth');
const { requirePlan } = require('../middleware/planCheck');

const router = express.Router();
router.use(protect, requirePlan('silver'));

async function getKid(kidId, familyId) {
  return await db.get('SELECT id,name FROM kids WHERE id=? AND family_id=? AND is_active=1', kidId, familyId);
}

// GET /school/:kidId
router.get('/:kidId', async (req, res) => {
  const kid = await getKid(req.params.kidId, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });
  const entries = await db.all('SELECT * FROM school_points WHERE kid_id=? ORDER BY date DESC', kid.id);
  res.json({ kid, entries });
});

// POST /school/:kidId
router.post('/:kidId', async (req, res) => {
  const kid = await getKid(req.params.kidId, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });

  const { title, points, subject = 'Academic', period = 'daily', date = new Date().toISOString().slice(0,10), note = '' } = req.body;
  if (!title || points === undefined) return res.status(400).json({ error: 'title and points required' });

  // Premium restriction for weekly/special_award
  if (['weekly','special_award'].includes(period) && req.subscription?.plan !== 'premium')
    return res.status(403).json({ error: 'Weekly and Special Award entries require Premium plan', code: 'PLAN_INSUFFICIENT' });

  const id = uuid();
  await db.run('INSERT INTO school_points (id, kid_id, title, subject, period, points, date, note, logged_by) VALUES (?,?,?,?,?,?,?,?,?)', id, kid.id, title, subject, period, Number(points), date, note, req.user.slot);

  // Add to kid total points
  await db.run('UPDATE kid_points SET total_points = total_points + ? WHERE kid_id=?', Number(points), kid.id);

  res.status(201).json({ message: 'School entry added', entry: await db.get('SELECT * FROM school_points WHERE id=?', id) });
});

// PUT /school/:kidId/:id
router.put('/:kidId/:id', async (req, res) => {
  const kid   = await getKid(req.params.kidId, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });
  const entry = await db.get('SELECT * FROM school_points WHERE id=? AND kid_id=?', req.params.id, kid.id);
  if (!entry) return res.status(404).json({ error: 'Entry not found' });

  const { title, points, subject, period, date, note } = req.body;
  // Adjust total points for difference
  if (points !== undefined) {
    const diff = Number(points) - entry.points;
    await db.run('UPDATE kid_points SET total_points = total_points + ? WHERE kid_id=?', diff, kid.id);
  }
  await db.run('UPDATE school_points SET title=COALESCE(?,title), points=COALESCE(?,points), subject=COALESCE(?,subject), period=COALESCE(?,period), date=COALESCE(?,date), note=COALESCE(?,note) WHERE id=?', title||null, points!==undefined?Number(points):null, subject||null, period||null, date||null, note||null, entry.id);
  res.json({ message: 'Entry updated' });
});

// DELETE /school/:kidId/:id
router.delete('/:kidId/:id', async (req, res) => {
  const kid   = await getKid(req.params.kidId, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });
  const entry = await db.get('SELECT * FROM school_points WHERE id=? AND kid_id=?', req.params.id, kid.id);
  if (!entry) return res.status(404).json({ error: 'Entry not found' });
  await db.run('UPDATE kid_points SET total_points = total_points - ? WHERE kid_id=?', entry.points, kid.id);
  await db.run('DELETE FROM school_points WHERE id=?', entry.id);
  res.json({ message: 'Entry deleted' });
});

// GET /school/:kidId/monthly
router.get('/:kidId/monthly', async (req, res) => {
  const kid = await getKid(req.params.kidId, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });
  const month = req.query.month || new Date().toISOString().slice(0, 7);
  const entries = await db.all('SELECT * FROM school_points WHERE kid_id=? AND date LIKE ? ORDER BY date DESC', kid.id, `${month}%`);
  const bySubject = {};
  for (const e of entries) {
    if (!bySubject[e.subject]) bySubject[e.subject] = 0;
    bySubject[e.subject] += e.points;
  }
  const total = entries.reduce((s, e) => s + e.points, 0);
  res.json({ kid, month, total, by_subject: bySubject, entries });
});

module.exports = router;
