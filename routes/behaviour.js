// ZobbyKids — Behaviour Profile Routes
'use strict';
const express = require('express');
const router  = express.Router();
const db      = require('../db');
const { protect } = require('../middleware/auth');
router.use(protect);

// GET /behaviour/:kidId
router.get('/:kidId', async (req, res) => {
  try {
    const r = await db.query(
      'SELECT * FROM kid_behaviour_profiles WHERE kid_id=$1 AND family_id=$2',
      [req.params.kidId, req.user.family_id]
    );
    const profile = r.rows[0];
    if (!profile) return res.json({ profile: { likes:[],dislikes:[],allergies:[],hobbies:[],interests:[],sensory:[],triggers:[],calming:[] } });
    res.json({ profile });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// PATCH /behaviour/:kidId/:section
router.patch('/:kidId/:section', async (req, res) => {
  const { section } = req.params;
  const allowed = ['likes','dislikes','allergies','hobbies','interests','sensory','triggers','calming'];
  if (!allowed.includes(section)) return res.status(400).json({ error: 'Invalid section' });
  const items = req.body.items || [];
  try {
    await db.query(
      `INSERT INTO kid_behaviour_profiles (kid_id, family_id, ${section}, updated_at)
       VALUES ($1,$2,$3,NOW())
       ON CONFLICT (kid_id) DO UPDATE SET ${section}=$3, updated_at=NOW()`,
      [req.params.kidId, req.user.family_id, JSON.stringify(items)]
    );
    res.json({ message: 'Saved', section, items });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
