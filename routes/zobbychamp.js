// server/routes/zobbychamp.js
// ZobbyChamp — 5 Pillars Health Challenge
// 100% original ZobbyKids IP
// Pillars: move, think, fuel, glow, share
// Scoring: easy=5, good=10, excellent=15  |  Weekly target: 100pts

const express = require('express');
const router  = express.Router();
const { v4: uuidv4 } = require('uuid');
const db      = require('../db');
const { protect } = require('../middleware/auth');

router.use(protect);

const POINTS = { easy: 5, good: 10, excellent: 15 };
const MILESTONES = [
  { key: 'starter',     label: 'Starter',    pts: 100  },
  { key: 'rising_star', label: 'Rising Star', pts: 300  },
  { key: 'champion',    label: 'Champion',    pts: 500  },
  { key: 'zobbychamp',  label: 'ZobbyChamp!', pts: 1000 },
];

// ── GET DASHBOARD ─────────────────────────────────────────────────────────────
router.get('/:kidId', async (req, res) => {
  try {
    const { kidId } = req.params;
    const familyId  = req.user.family_id;

    const kid = await db.get(
      'SELECT id, name FROM kids WHERE id=? AND family_id=? AND is_active=1',
      kidId, familyId
    );
    if (!kid) return res.status(404).json({ error: 'Child not found' });

    // Weekly window Mon–Sun
    const now    = new Date();
    const day    = now.getDay() === 0 ? 6 : now.getDay() - 1;
    const wStart = new Date(now); wStart.setDate(now.getDate() - day);
    const wEnd   = new Date(wStart); wEnd.setDate(wStart.getDate() + 6);
    const ws = wStart.toISOString().split('T')[0];
    const we = wEnd.toISOString().split('T')[0];

    // Weekly totals
    const weekRow = await db.get(
      `SELECT COALESCE(SUM(points_earned),0) as week_pts, COUNT(*) as week_entries
       FROM zobbychamp_entries WHERE kid_id=? AND entry_date BETWEEN ? AND ?`,
      kidId, ws, we
    );

    // All-time totals
    const totalRow = await db.get(
      `SELECT COALESCE(SUM(points_earned),0) as total_pts, COUNT(*) as total_entries
       FROM zobbychamp_entries WHERE kid_id=?`,
      kidId
    );

    // Pillar breakdown this week
    const pillarRows = await db.all(
      `SELECT pillar, COALESCE(SUM(points_earned),0) as pts
       FROM zobbychamp_entries WHERE kid_id=? AND entry_date BETWEEN ? AND ?
       GROUP BY pillar`,
      kidId, ws, we
    );
    const pillars = { move: 0, think: 0, fuel: 0, glow: 0, share: 0 };
    pillarRows.forEach(r => { pillars[r.pillar] = parseInt(r.pts); });

    // Recent entries
    const recent = await db.all(
      `SELECT id, pillar, activity_desc, effort_level, points_earned, entry_date, notes
       FROM zobbychamp_entries WHERE kid_id=?
       ORDER BY entry_date DESC, created_at DESC LIMIT 20`,
      kidId
    );

    // Milestones earned
    const mileRows = await db.all(
      'SELECT milestone FROM zobbychamp_milestones WHERE kid_id=?',
      kidId
    );
    const earned = mileRows.map(r => r.milestone);

    const weekPts  = parseInt(weekRow.week_pts)  || 0;
    const totalPts = parseInt(totalRow.total_pts) || 0;

    // Award new milestones
    for (const m of MILESTONES) {
      if (totalPts >= m.pts && !earned.includes(m.key)) {
        await db.run(
          `INSERT INTO zobbychamp_milestones (id, family_id, kid_id, milestone, total_pts_at, earned_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (kid_id, milestone) DO NOTHING`,
          uuidv4(), familyId, kidId, m.key, totalPts, new Date().toISOString()
        );
        earned.push(m.key);
      }
    }

    const nextMilestone = MILESTONES.find(m => totalPts < m.pts) || null;

    res.json({
      kid:  { id: kid.id, name: kid.name },
      week: {
        start:       ws,
        end:         we,
        points:      weekPts,
        target:      100,
        progress_pct: Math.min(100, Math.round((weekPts / 100) * 100)),
        entries:     parseInt(weekRow.week_entries) || 0,
        qualified:   weekPts >= 100,
      },
      all_time: {
        total_pts:     totalPts,
        total_entries: parseInt(totalRow.total_entries) || 0,
      },
      pillars,
      milestones: {
        earned,
        next:        nextMilestone,
        pts_to_next: nextMilestone ? Math.max(0, nextMilestone.pts - totalPts) : 0,
      },
      recent_entries: recent,
    });
  } catch (err) {
    console.error('ZobbyChamp GET error:', err);
    res.status(500).json({ error: 'Server error', detail: err.message });
  }
});

// ── LOG ENTRY ─────────────────────────────────────────────────────────────────
router.post('/:kidId', async (req, res) => {
  try {
    const { kidId } = req.params;
    const familyId  = req.user.family_id;
    const { pillar, activity_desc, effort_level = 'good', entry_date, notes } = req.body;

    if (!pillar || !activity_desc)
      return res.status(400).json({ error: 'pillar and activity_desc are required' });
    if (!['move','think','fuel','glow','share'].includes(pillar))
      return res.status(400).json({ error: 'Invalid pillar. Use: move, think, fuel, glow, share' });
    if (!['easy','good','excellent'].includes(effort_level))
      return res.status(400).json({ error: 'effort_level must be easy, good or excellent' });

    const kid = await db.get(
      'SELECT id FROM kids WHERE id=? AND family_id=? AND is_active=1',
      kidId, familyId
    );
    if (!kid) return res.status(404).json({ error: 'Child not found' });

    const id     = uuidv4();
    const points = POINTS[effort_level];
    const date   = entry_date || new Date().toISOString().split('T')[0];
    const now    = new Date().toISOString();

    await db.run(
      `INSERT INTO zobbychamp_entries
         (id, family_id, kid_id, logged_by, pillar, activity_desc, effort_level, points_earned, entry_date, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, familyId, kidId, req.user.id, pillar, activity_desc, effort_level, points, date, notes || null, now
    );

    res.status(201).json({
      message:       'Entry logged!',
      entry_id:      id,
      points_earned: points,
      pillar,
      effort_level,
    });
  } catch (err) {
    console.error('ZobbyChamp POST error:', err);
    res.status(500).json({ error: 'Server error', detail: err.message });
  }
});

// ── GET ALL ENTRIES ───────────────────────────────────────────────────────────
router.get('/:kidId/entries', async (req, res) => {
  try {
    const { kidId } = req.params;
    const familyId  = req.user.family_id;
    const month     = req.query.month || new Date().toISOString().slice(0, 7);
    const [yr, mo]  = month.split('-');
    const start     = `${yr}-${mo}-01`;
    const end       = new Date(yr, parseInt(mo), 0).toISOString().split('T')[0];

    const entries = await db.all(
      `SELECT * FROM zobbychamp_entries
       WHERE kid_id=? AND family_id=? AND entry_date BETWEEN ? AND ?
       ORDER BY entry_date DESC, created_at DESC`,
      kidId, familyId, start, end
    );
    res.json({ entries, period: { start, end } });
  } catch (err) {
    res.status(500).json({ error: 'Server error', detail: err.message });
  }
});

// ── DELETE ENTRY ──────────────────────────────────────────────────────────────
router.delete('/:kidId/entry/:entryId', async (req, res) => {
  try {
    const { kidId, entryId } = req.params;
    const familyId = req.user.family_id;
    await db.run(
      'DELETE FROM zobbychamp_entries WHERE id=? AND kid_id=? AND family_id=?',
      entryId, kidId, familyId
    );
    res.json({ message: 'Entry deleted' });
  } catch (err) {
    res.status(500).json({ error: 'Server error', detail: err.message });
  }
});

module.exports = router;
