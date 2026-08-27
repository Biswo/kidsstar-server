const express = require('express');
const router = express.Router();
const db = require('../db');
const { protect } = require('../middleware/auth');

router.post('/accept-policy', protect, async (req, res) => {
  const { policy_version } = req.body;
  if (!policy_version) return res.status(400).json({ error: 'policy_version required' });
  await db.run(`UPDATE families SET accepted_policy_version = ?, policy_accepted_at = datetime('now') WHERE id = ?`, policy_version, req.user.family_id);
  res.json({ success: true, accepted_policy_version: policy_version });
});

router.delete('/kids/:kidId', protect, async (req, res) => {
  const { kidId } = req.params;
  const kid = await db.get(`SELECT * FROM kids WHERE id = ? AND family_id = ?`, kidId, req.user.family_id);
  if (!kid) return res.status(404).json({ error: 'Child not found' });
  await db.run(`UPDATE consent_records SET revoked_at = datetime('now'), revoked_reason = 'child_deleted' WHERE kid_id = ?`, kidId);
  const tables = ['activity_logs','school_points','health_contacts','medical_records','vaccinations','appointments','medications','growth_records','allergy_records','condition_records','baby_milestones','first_words','special_star_logs','screen_time_logs','diary_entries','diary_contacts','diary_dates','diary_memories','daily_routine_logs','point_rewards','reward_goals','kid_points'];
  for (const t of tables) { try { await db.run(`DELETE FROM ${t} WHERE kid_id = ?`, kidId); } catch(e){} }
  await db.run(`DELETE FROM kids WHERE id = ?`, kidId);
  res.json({ success: true, message: `All data for ${kid.name} permanently deleted.`, deleted_at: new Date().toISOString() });
});

router.delete('/account', protect, async (req, res) => {
  const familyId = req.user.family_id;
  await db.run(`UPDATE consent_records SET revoked_at = datetime('now'), revoked_reason = 'account_deleted' WHERE family_id = ?`, familyId);
  await db.run(`DELETE FROM refresh_tokens WHERE user_id IN (SELECT id FROM users WHERE family_id = ?)`, familyId);
  const kids = await db.all(`SELECT id FROM kids WHERE family_id = ?`, familyId);
  const tables = ['activity_logs','school_points','health_contacts','medical_records','vaccinations','appointments','medications','growth_records','allergy_records','condition_records','baby_milestones','first_words','special_star_logs','screen_time_logs','diary_entries','diary_contacts','diary_dates','diary_memories','daily_routine_logs','point_rewards','reward_goals','kid_points'];
  for (const kid of kids) { for (const t of tables) { try { await db.run(`DELETE FROM ${t} WHERE kid_id = ?`, kid.id); } catch(e){} } }
  await db.run(`DELETE FROM kids WHERE family_id = ?`, familyId);
  await db.run(`DELETE FROM users WHERE family_id = ?`, familyId);
  await db.run(`DELETE FROM subscriptions WHERE family_id = ?`, familyId);
  await db.run(`DELETE FROM families WHERE id = ?`, familyId);
  res.json({ success: true, message: 'Account permanently deleted.', deleted_at: new Date().toISOString() });
});

module.exports = router;
