// ╔══════════════════════════════════════════════════════════════════╗
// ║  KidsStar — Referrals API                                        ║
// ║  © 2025 Biswo Thapa · All Rights Reserved                        ║
// ╚══════════════════════════════════════════════════════════════════╝
const express = require('express');
const router  = express.Router();
const db      = require('../db');
const { v4: uuid } = require('uuid');
const { requireAuth } = require('../middleware/auth');
router.use(requireAuth);

// ── GET /referrals/mine ───────────────────────────────────────────
router.get('/mine', async (req, res) => {
  const userId   = req.user.id;
  const user     = await db.get('SELECT * FROM users WHERE id=?', userId);
  const refCode  = user.referral_code || generateRefCode(user);

  const referrals = await db.all(`
    SELECT r.*, u.email as referred_email, u.display_name as referred_name
    FROM referrals r
    LEFT JOIN users u ON r.referred_user_id = u.id
    WHERE r.referrer_user_id = ?
    ORDER BY r.created_at DESC
  `, userId);

  res.json({
    referral_code: refCode,
    referrals: referrals.map(async r => ({
      id:     r.id,
      email:  r.referred_email || r.invite_email,
      name:   r.referred_name  || r.invite_email?.split('@')[0],
      status: r.status,
      date:   r.created_at?.slice(0,10),
    })),
  });
});

// ── POST /referrals/invite ─────────────────────────────────────────
router.post('/invite', async (req, res) => {
  const { email } = req.body;
  if (!email?.includes('@')) return res.status(400).json({ error:'Valid email required' });

  const existing = await db.get('SELECT id FROM referrals WHERE referrer_user_id=? AND invite_email=?', req.user.id, email);
  if (existing) return res.status(409).json({ error:'Already invited this email' });

  const id = uuid();
  await db.run('INSERT INTO referrals (id, referrer_user_id, invite_email, status, created_at) VALUES (?,?,?,?,?)', id, req.user.id, email, 'pending', new Date().toISOString());

  // TODO: Send actual email via SendGrid/SES
  res.json({ success:true, message:`Invite sent to ${email}` });
});

// ── POST /referrals/claim-reward ───────────────────────────────────
router.post('/claim-reward', async (req, res) => {
  const confirmed = await db.get('SELECT COUNT(*) as cnt FROM referrals WHERE referrer_user_id=? AND status=?', req.user.id, 'confirmed');
  if (confirmed.cnt < 3) return res.status(400).json({ error:`Need ${3-confirmed.cnt} more confirmed referrals` });

  // Add 30 days to subscription
  const sub = await db.get('SELECT * FROM subscriptions WHERE family_id=?', req.user.familyId);
  if (!sub) return res.status(404).json({ error:'Subscription not found' });

  const currentEnd = new Date(sub.current_period_end || new Date());
  currentEnd.setDate(currentEnd.getDate() + 30);
  await db.run('UPDATE subscriptions SET current_period_end=? WHERE family_id=?', currentEnd.toISOString(), req.user.familyId);

  res.json({ success:true, message:'1 month FREE added!', subscription: { current_period_end: currentEnd.toISOString() } });
});

// ── GET /referrals/stats (admin) ───────────────────────────────────
router.get('/stats', async (req, res) => {
  if (req.user.role !== 'superadmin') return res.status(403).json({ error:'Forbidden' });
  const total     = await db.get('SELECT COUNT(*) as cnt FROM referrals')?.cnt || 0;
  const confirmed = await db.get("SELECT COUNT(*) as cnt FROM referrals WHERE status='confirmed'")?.cnt || 0;
  const pending   = await db.get("SELECT COUNT(*) as cnt FROM referrals WHERE status='pending'")?.cnt || 0;
  res.json({ total, confirmed, pending, rewards_given:0 });
});

async function generateRefCode(user) {
  const code = 'KIDS' + Math.random().toString(36).slice(2,6).toUpperCase();
  await db.run('UPDATE users SET referral_code=? WHERE id=?', code, user.id);
  return code;
}

module.exports = router;
