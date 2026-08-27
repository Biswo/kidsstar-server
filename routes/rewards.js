'use strict';
const express = require('express');
const router  = express.Router();
const { v4: uuidv4 } = require('uuid');
const db      = require('../db');
const { protect } = require('../middleware/auth');

router.use(protect);

async function getKid(kidId, familyId) {
  return db.get('SELECT * FROM kids WHERE id=? AND family_id=? AND is_active=1', kidId, familyId);
}

router.get('/:kidId', async (req, res) => {
  try {
    const kid = await getKid(req.params.kidId, req.user.family_id);
    if (!kid) return res.status(404).json({ error: 'Child not found' });
    const goals  = await db.all('SELECT * FROM reward_goals WHERE kid_id=? ORDER BY status ASC, created_at DESC', kid.id);
    const points = await db.get('SELECT total_points FROM kid_points WHERE kid_id=?', kid.id);
    res.json({ kid, goals, current_points: Math.max(0, points?.total_points || 0) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/:kidId/goals', async (req, res) => {
  try {
    const kid = await getKid(req.params.kidId, req.user.family_id);
    if (!kid) return res.status(404).json({ error: 'Child not found' });
    const { reward_name, title, description, icon, target_points, reward_type, duration_days, duration_label, deadline } = req.body;
    const goalName = reward_name || title;
    if (!goalName || !target_points) return res.status(400).json({ error: 'reward_name and target_points are required' });
    const id = uuidv4();
    await db.query(
      `INSERT INTO reward_goals
         (id, kid_id, family_id, title, description, icon,
          target_points, current_points, status,
          reward_type, duration_days, duration_label, deadline,
          created_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,0,'active',$8,$9,$10,$11,$12,NOW())`,
      [id, kid.id, req.user.family_id, goalName,
       description||'', icon||'star', target_points,
       reward_type||'treat', duration_days||null,
       duration_label||null, deadline||null, req.user.slot||'p1']
    );
    const newGoal = await db.get('SELECT * FROM reward_goals WHERE id=?', id);
    res.status(201).json({ success: true, goal: newGoal });
  } catch (e) {
    console.error('[POST rewards]', e.message);
    res.status(500).json({ error: e.message });
  }
});

router.put('/:kidId/:goalId', async (req, res) => {
  try {
    const kid = await getKid(req.params.kidId, req.user.family_id);
    if (!kid) return res.status(404).json({ error: 'Child not found' });
    const existing = await db.get('SELECT * FROM reward_goals WHERE id=? AND kid_id=?', req.params.goalId, kid.id);
    if (!existing) return res.status(404).json({ error: 'Goal not found' });
    const { title, description, icon, target_points, reward_type, status } = req.body;
    await db.run(
      'UPDATE reward_goals SET title=?, description=?, icon=?, target_points=?, reward_type=?, status=? WHERE id=?',
      title||existing.title, description??existing.description,
      icon||existing.icon, target_points||existing.target_points,
      reward_type||existing.reward_type, status||existing.status, existing.id
    );
    res.json({ success: true, goal: await db.get('SELECT * FROM reward_goals WHERE id=?', existing.id) });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.post('/:kidId/:goalId/complete', async (req, res) => {
  try {
    const kid = await getKid(req.params.kidId, req.user.family_id);
    if (!kid) return res.status(404).json({ error: 'Child not found' });
    const existing = await db.get('SELECT * FROM reward_goals WHERE id=? AND kid_id=?', req.params.goalId, kid.id);
    if (!existing) return res.status(404).json({ error: 'Goal not found' });
    await db.run("UPDATE reward_goals SET status='completed', completed_at=NOW() WHERE id=?", existing.id);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.patch('/:kidId/:goalId/keep', async (req, res) => {
  try {
    const kid = await getKid(req.params.kidId, req.user.family_id);
    if (!kid) return res.status(404).json({ error: 'Child not found' });
    await db.run("UPDATE reward_goals SET status='active', completed_at=NULL WHERE id=? AND kid_id=?",
      req.params.goalId, kid.id);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

router.delete('/:kidId/:goalId', async (req, res) => {
  try {
    const kid = await getKid(req.params.kidId, req.user.family_id);
    if (!kid) return res.status(404).json({ error: 'Child not found' });

    const goal = await db.get('SELECT * FROM reward_goals WHERE id=? AND kid_id=?', req.params.goalId, kid.id);
    if (!goal) return res.status(404).json({ error: 'Goal not found' });

    const slot = req.user.slot || 'p1';
    const partnerLabel = slot === 'p1' ? 'Parent 2' : 'Parent 1';

    // Partner already requested — approve and delete
    if (goal.pending_delete_by && goal.pending_delete_by !== slot) {
      await db.query('DELETE FROM reward_goals WHERE id=$1', [goal.id]);
      return res.json({ success: true, deleted: true, message: 'Reward deleted after partner approval' });
    }

    // Same parent taps again — cancel the request
    if (goal.pending_delete_by === slot) {
      await db.query('UPDATE reward_goals SET pending_delete_by=NULL WHERE id=$1', [goal.id]);
      return res.json({ success: true, deleted: false, message: 'Delete request cancelled' });
    }

    // First request — mark pending
    await db.query('UPDATE reward_goals SET pending_delete_by=$1 WHERE id=$2', [slot, goal.id]);
    res.json({ success: true, deleted: false, pending: true, message: `Delete request sent. ${partnerLabel} must approve on their device.` });
  } catch (e) {
    console.error('[DELETE rewards]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// POST /rewards/:kidId/:goalId/approve-delete
router.post('/:kidId/:goalId/approve-delete', async (req, res) => {
  try {
    const kid = await getKid(req.params.kidId, req.user.family_id);
    if (!kid) return res.status(404).json({ error: 'Child not found' });
    const goal = await db.get('SELECT * FROM reward_goals WHERE id=? AND kid_id=?', req.params.goalId, kid.id);
    if (!goal) return res.status(404).json({ error: 'Goal not found' });
    const slot = req.user.slot || 'p1';
    if (!goal.pending_delete_by) return res.status(400).json({ error: 'No delete request pending' });
    if (goal.pending_delete_by === slot) return res.status(403).json({ error: 'Cannot approve your own delete request' });
    await db.query('DELETE FROM reward_goals WHERE id=$1', [goal.id]);
    res.json({ success: true, deleted: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

// POST /rewards/:kidId/:goalId/reject-delete
router.post('/:kidId/:goalId/reject-delete', async (req, res) => {
  try {
    const kid = await getKid(req.params.kidId, req.user.family_id);
    if (!kid) return res.status(404).json({ error: 'Child not found' });
    await db.query('UPDATE reward_goals SET pending_delete_by=NULL WHERE id=$1 AND kid_id=$2', [req.params.goalId, kid.id]);
    res.json({ success: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
