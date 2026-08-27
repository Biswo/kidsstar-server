// ╔══════════════════════════════════════════════════════════════════╗
// ║  KidsStar — Family Routes                                        ║
// ║  © 2025 Biswo Thapa · All Rights Reserved                        ║
// ╚══════════════════════════════════════════════════════════════════╝
'use strict';
const express  = require('express');
const { v4: uuid } = require('uuid');
const db       = require('../db');
const { protect } = require('../middleware/auth');
const router   = express.Router();

async function genCode() { return Math.random().toString(36).substring(2,8).toUpperCase(); }

// GET /family
router.get('/', protect, async (req, res) => {
  const family  = await db.get('SELECT * FROM families WHERE id=?', req.user.family_id);
  if (!family)  return res.status(404).json({ error:'Family not found' });
  const members = await db.all('SELECT id,name,email,slot,first_name,last_name,display_name,relationship,profile_complete,email_verified FROM users WHERE family_id=?', req.user.family_id);
  const kids    = await db.all('SELECT * FROM kids WHERE family_id=? AND is_active=1', req.user.family_id);
  const sub     = await db.get('SELECT * FROM subscriptions WHERE family_id=?', req.user.family_id);
  res.json({ family:{ id:family.id, family_name:family.family_name, invite_code:family.invite_code, created_at:family.created_at }, members, kids, subscription:sub });
});


// POST /family/invite-partner — P1 sends invite email with code to partner
router.post('/invite-partner', protect, async (req, res) => {
  try {
    const { email } = req.body;
    if (!email || !email.includes('@')) return res.status(400).json({ error: 'Valid email required' });

    const family = await db.get('SELECT * FROM families WHERE id=?', req.user.family_id);
    if (!family) return res.status(404).json({ error: 'Family not found' });

    const { sendPartnerInviteEmail } = require('../services/email');
    await sendPartnerInviteEmail({
      to: email,
      inviterName: req.user.display_name || req.user.name || 'A family member',
      familyName: family.family_name || 'their family',
      inviteCode: family.invite_code,
    });

    res.json({ message: 'Invite sent', invite_code: family.invite_code });
  } catch (err) {
    console.error('[invite-partner]', err.message);
    res.status(500).json({ error: 'Could not send invite' });
  }
});

// POST /family/join — partner joins using name + code + password, no auth required
router.post('/join', async (req, res) => {
  try {
    const { name, code, password } = req.body;
    if (!name || !code || !password) {
      return res.status(400).json({ error: 'Name, code, and password are all required' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }

    const family = await db.get('SELECT * FROM families WHERE invite_code=?', code.toUpperCase().trim());
    if (!family) return res.status(404).json({ error: 'Invalid invite code' });

    const existingP2 = await db.get('SELECT id FROM users WHERE family_id=? AND slot=?', family.id, 'p2');
    if (existingP2) return res.status(409).json({ error: 'This family already has a second parent' });

    const bcrypt = require('bcryptjs');
    const jwt = require('jsonwebtoken');
    

    const passwordHash = await bcrypt.hash(password, 10);
    const userId = uuid();
    const now = new Date().toISOString();

    await db.run(
      `INSERT INTO users (id, family_id, slot, name, email, password_hash, display_name, profile_complete, email_verified, role, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      userId, family.id, 'p2', name, `p2-${userId}@zobbykids.internal`, passwordHash, name, 1, 1, 'user', now, now
    );

    const JWT_SECRET = process.env.JWT_SECRET || 'kidsstar-dev-secret-change-in-prod';
    const accessToken = jwt.sign({ sub: userId }, JWT_SECRET, { expiresIn: '7d' });
    const refreshToken = jwt.sign({ sub: userId, type: 'refresh' }, JWT_SECRET, { expiresIn: '30d' });

    const user = await db.get('SELECT * FROM users WHERE id=?', userId);
    const subscription = await db.get('SELECT * FROM subscriptions WHERE family_id=?', family.id);

    res.json({
      access_token: accessToken,
      refresh_token: refreshToken,
      user: { ...user, family_id: family.id },
      family: { invite_code: family.invite_code, family_name: family.family_name },
      subscription,
    });
  } catch (err) {
    console.error('[family/join]', err.message);
    res.status(500).json({ error: 'Could not join family' });
  }
});

// POST /family/regenerate-code — P1 only
router.post('/regenerate-code', protect, async (req, res) => {
  const user = await db.get('SELECT * FROM users WHERE id=?', req.user.id);
  if (user.slot !== 'p1') return res.status(403).json({ error:'Only Parent 1 can regenerate the code' });
  const newCode = await genCode();
  await db.run('UPDATE families SET invite_code=?, updated_at=? WHERE id=?', newCode, new Date().toISOString(), req.user.family_id);
  res.json({ message:'Code regenerated', invite_code: newCode });
});

// POST /family/remove-partner — P1 only
router.post('/remove-partner', protect, async (req, res) => {
  const user = await db.get('SELECT * FROM users WHERE id=?', req.user.id);
  if (user.slot !== 'p1') return res.status(403).json({ error:'Only Parent 1 can remove the partner' });
  const partner = await db.get("SELECT * FROM users WHERE family_id=? AND slot='p2'", req.user.family_id);
  if (!partner) return res.status(404).json({ error:'No partner found' });
  await db.run('DELETE FROM refresh_tokens WHERE user_id=?', partner.id);
  await db.run("UPDATE users SET slot='removed_p2', family_id=NULL, updated_at=? WHERE id=?", new Date().toISOString(), partner.id);
  res.json({ message:`${partner.name} removed from family` });
});

// GET /family/members
router.get('/members', protect, async (req, res) => {
  const members = await db.all('SELECT id,name,email,slot,display_name,relationship,profile_complete FROM users WHERE family_id=?', req.user.family_id);
  res.json({ members });
});

module.exports = router;
