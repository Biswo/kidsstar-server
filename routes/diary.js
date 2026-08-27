// ╔══════════════════════════════════════════════════════════════════╗
// ║  KidsStar — Kids Diary API                                       ║
// ║  Diary entries · Contact book · Important dates · Memories       ║
// ║  © 2025 Biswo Thapa · All Rights Reserved                        ║
// ╚══════════════════════════════════════════════════════════════════╝
'use strict';
const express = require('express');
const router  = express.Router();
const db      = require('../db');
const { v4: uuid } = require('uuid');
const { protect } = require('../middleware/auth');
const { requirePlan } = require('../middleware/planCheck');

router.use(protect, requirePlan('silver'));

async function kidOwned(kidId, familyId) {
  return await db.get('SELECT id FROM kids WHERE id=? AND family_id=? AND is_active=1', kidId, familyId);
}

// ══════════════════════════════════════════════════════════════════
//  DIARY ENTRIES
// ══════════════════════════════════════════════════════════════════

// GET /diary/:kidId/entries?from=&to=&category=
router.get('/:kidId/entries', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error: 'Access denied' });
  const { from, to, category, limit = 50, offset = 0 } = req.query;
  let sql = 'SELECT * FROM diary_entries WHERE kid_id=? AND family_id=?';
  const params = [req.params.kidId, req.user.family_id];
  if (from)     { sql += ' AND date >= ?'; params.push(from); }
  if (to)       { sql += ' AND date <= ?'; params.push(to); }
  if (category) { sql += ' AND category = ?'; params.push(category); }
  sql += ' ORDER BY date DESC, created_at DESC LIMIT ? OFFSET ?';
  params.push(Number(limit), Number(offset));
  const entries = db.prepare(sql).all(...params);
  const total = await db.get('SELECT COUNT(*) as c FROM diary_entries WHERE kid_id=?', req.params.kidId)?.c || 0;
  res.json({ entries, total });
});

// POST /diary/:kidId/entries
router.post('/:kidId/entries', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error: 'Access denied' });
  const { title, content = '', mood = 'happy', category = 'general', tags = [], is_private = 0 } = req.body;
  if (!title) return res.status(400).json({ error: 'title required' });
  const date = req.body.date || new Date().toISOString().slice(0, 10);
  const id = uuid();
  const now = new Date().toISOString();
  await db.run('INSERT INTO diary_entries (id, kid_id, family_id, date, title, content, mood, category, tags, is_private, logged_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', id, req.params.kidId, req.user.family_id, date, title, content, mood, category, JSON.stringify(tags), is_private ? 1 : 0, req.user.slot, now, now);
  res.status(201).json({ entry: await db.get('SELECT * FROM diary_entries WHERE id=?', id) });
});

// PUT /diary/:kidId/entries/:id
router.put('/:kidId/entries/:id', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error: 'Access denied' });
  const entry = await db.get('SELECT * FROM diary_entries WHERE id=? AND kid_id=?', req.params.id, req.params.kidId);
  if (!entry) return res.status(404).json({ error: 'Entry not found' });
  const { title, content, mood, category, tags, is_private } = req.body;
  await db.run('UPDATE diary_entries SET title=COALESCE(?,title), content=COALESCE(?,content), mood=COALESCE(?,mood), category=COALESCE(?,category), tags=COALESCE(?,tags), is_private=COALESCE(?,is_private), updated_at=? WHERE id=?', title||null, content||null, mood||null, category||null, tags ? JSON.stringify(tags) : null, is_private != null ? (is_private?1:0) : null, new Date().toISOString(), req.params.id);
  res.json({ entry: await db.get('SELECT * FROM diary_entries WHERE id=?', req.params.id) });
});

// DELETE /diary/:kidId/entries/:id
router.delete('/:kidId/entries/:id', async (req, res) => {
  await db.run('DELETE FROM diary_entries WHERE id=? AND kid_id=? AND family_id=?', req.params.id, req.params.kidId, req.user.family_id);
  res.json({ deleted: true });
});

// ══════════════════════════════════════════════════════════════════
//  CONTACT BOOK
// ══════════════════════════════════════════════════════════════════

// GET /diary/:kidId/contacts
router.get('/:kidId/contacts', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error: 'Access denied' });
  const contacts = await db.all('SELECT * FROM diary_contacts WHERE kid_id=? ORDER BY is_emergency DESC, priority DESC, name ASC', req.params.kidId);
  res.json({ contacts });
});

// POST /diary/:kidId/contacts
router.post('/:kidId/contacts', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error: 'Access denied' });
  const { name, relationship, phone, email, address, organisation, notes, is_emergency = 0, priority = 0 } = req.body;
  if (!name || !relationship) return res.status(400).json({ error: 'name and relationship required' });
  const id = uuid();
  const now = new Date().toISOString();
  await db.run('INSERT INTO diary_contacts (id, kid_id, family_id, name, relationship, phone, email, address, organisation, notes, is_emergency, priority, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)', id, req.params.kidId, req.user.family_id, name, relationship, phone||null, email||null, address||null, organisation||null, notes||null, is_emergency?1:0, priority, now, now);
  res.status(201).json({ contact: await db.get('SELECT * FROM diary_contacts WHERE id=?', id) });
});

// PUT /diary/:kidId/contacts/:id
router.put('/:kidId/contacts/:id', async (req, res) => {
  const c = await db.get('SELECT id FROM diary_contacts WHERE id=? AND kid_id=? AND family_id=?', req.params.id, req.params.kidId, req.user.family_id);
  if (!c) return res.status(404).json({ error: 'Contact not found' });
  const { name, relationship, phone, email, address, organisation, notes, is_emergency, priority } = req.body;
  await db.run('UPDATE diary_contacts SET name=COALESCE(?,name), relationship=COALESCE(?,relationship), phone=COALESCE(?,phone), email=COALESCE(?,email), address=COALESCE(?,address), organisation=COALESCE(?,organisation), notes=COALESCE(?,notes), is_emergency=COALESCE(?,is_emergency), priority=COALESCE(?,priority), updated_at=? WHERE id=?', name||null, relationship||null, phone||null, email||null, address||null, organisation||null, notes||null, is_emergency!=null?(is_emergency?1:0):null, priority||null, new Date().toISOString(), req.params.id);
  res.json({ contact: await db.get('SELECT * FROM diary_contacts WHERE id=?', req.params.id) });
});

// DELETE /diary/:kidId/contacts/:id
router.delete('/:kidId/contacts/:id', async (req, res) => {
  await db.run('DELETE FROM diary_contacts WHERE id=? AND kid_id=? AND family_id=?', req.params.id, req.params.kidId, req.user.family_id);
  res.json({ deleted: true });
});

// ══════════════════════════════════════════════════════════════════
//  IMPORTANT DATES
// ══════════════════════════════════════════════════════════════════

// GET /diary/:kidId/dates
router.get('/:kidId/dates', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error: 'Access denied' });
  const dates = await db.all('SELECT * FROM diary_dates WHERE kid_id=? ORDER BY date ASC', req.params.kidId);
  res.json({ dates });
});

// POST /diary/:kidId/dates
router.post('/:kidId/dates', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error: 'Access denied' });
  const { title, date, type = 'event', recurring = 0, reminder_days = 7, notes } = req.body;
  if (!title || !date) return res.status(400).json({ error: 'title and date required' });
  const id = uuid();
  await db.run('INSERT INTO diary_dates (id, kid_id, family_id, title, date, type, recurring, reminder_days, notes, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)', id, req.params.kidId, req.user.family_id, title, date, type, recurring?1:0, reminder_days, notes||null, new Date().toISOString());
  res.status(201).json({ date: await db.get('SELECT * FROM diary_dates WHERE id=?', id) });
});

// PUT /diary/:kidId/dates/:id
router.put('/:kidId/dates/:id', async (req, res) => {
  const d = await db.get('SELECT id FROM diary_dates WHERE id=? AND kid_id=?', req.params.id, req.params.kidId);
  if (!d) return res.status(404).json({ error: 'Date not found' });
  const { title, date, type, recurring, reminder_days, notes } = req.body;
  await db.run('UPDATE diary_dates SET title=COALESCE(?,title), date=COALESCE(?,date), type=COALESCE(?,type), recurring=COALESCE(?,recurring), reminder_days=COALESCE(?,reminder_days), notes=COALESCE(?,notes) WHERE id=?', title||null, date||null, type||null, recurring!=null?(recurring?1:0):null, reminder_days||null, notes||null, req.params.id);
  res.json({ date: await db.get('SELECT * FROM diary_dates WHERE id=?', req.params.id) });
});

// DELETE /diary/:kidId/dates/:id
router.delete('/:kidId/dates/:id', async (req, res) => {
  await db.run('DELETE FROM diary_dates WHERE id=? AND kid_id=?', req.params.id, req.params.kidId);
  res.json({ deleted: true });
});

// ══════════════════════════════════════════════════════════════════
//  MEMORIES
// ══════════════════════════════════════════════════════════════════

// GET /diary/:kidId/memories
router.get('/:kidId/memories', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error: 'Access denied' });
  const { category, limit = 30, offset = 0 } = req.query;
  let sql = 'SELECT * FROM diary_memories WHERE kid_id=?';
  const params = [req.params.kidId];
  if (category) { sql += ' AND category=?'; params.push(category); }
  sql += ' ORDER BY date DESC LIMIT ? OFFSET ?';
  params.push(Number(limit), Number(offset));
  const memories = db.prepare(sql).all(...params);
  res.json({ memories });
});

// POST /diary/:kidId/memories
router.post('/:kidId/memories', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error: 'Access denied' });
  const { title, date, photo_url, caption, category = 'memory', tags = [] } = req.body;
  if (!date) return res.status(400).json({ error: 'date required' });
  const id = uuid();
  await db.run('INSERT INTO diary_memories (id, kid_id, family_id, title, date, photo_url, caption, category, tags, logged_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', id, req.params.kidId, req.user.family_id, title||null, date, photo_url||null, caption||null, category, JSON.stringify(tags), req.user.slot, new Date().toISOString());
  res.status(201).json({ memory: await db.get('SELECT * FROM diary_memories WHERE id=?', id) });
});

// DELETE /diary/:kidId/memories/:id
router.delete('/:kidId/memories/:id', async (req, res) => {
  await db.run('DELETE FROM diary_memories WHERE id=? AND kid_id=?', req.params.id, req.params.kidId);
  res.json({ deleted: true });
});

// ══════════════════════════════════════════════════════════════════
//  FULL DIARY SUMMARY
// ══════════════════════════════════════════════════════════════════

// GET /diary/:kidId/summary
router.get('/:kidId/summary', async (req, res) => {
  if (!await kidOwned(req.params.kidId, req.user.family_id)) return res.status(403).json({ error: 'Access denied' });
  const kid = await db.get('SELECT id, name, dob, emoji FROM kids WHERE id=?', req.params.kidId);
  const entryCount  = await db.get('SELECT COUNT(*) as c FROM diary_entries WHERE kid_id=?', req.params.kidId)?.c || 0;
  const contactCount = await db.get('SELECT COUNT(*) as c FROM diary_contacts WHERE kid_id=?', req.params.kidId)?.c || 0;
  const dateCount   = await db.get('SELECT COUNT(*) as c FROM diary_dates WHERE kid_id=?', req.params.kidId)?.c || 0;
  const memoryCount = await db.get('SELECT COUNT(*) as c FROM diary_memories WHERE kid_id=?', req.params.kidId)?.c || 0;
  const recentEntries = await db.all('SELECT id, date, title, mood, category FROM diary_entries WHERE kid_id=? ORDER BY date DESC LIMIT 5', req.params.kidId);
  const emergencyContacts = await db.all('SELECT * FROM diary_contacts WHERE kid_id=? AND is_emergency=1 ORDER BY priority DESC', req.params.kidId);
  const upcomingDates = await db.all("SELECT * FROM diary_dates WHERE kid_id=? AND date >= date('now') ORDER BY date ASC LIMIT 5", req.params.kidId);
  res.json({ kid, stats: { entries: entryCount, contacts: contactCount, dates: dateCount, memories: memoryCount }, recent_entries: recentEntries, emergency_contacts: emergencyContacts, upcoming_dates: upcomingDates });
});

module.exports = router;
