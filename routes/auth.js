// ╔══════════════════════════════════════════════════════════╗
// ║  KidsStar — Auth Routes                                  ║
// ║  POST /auth/register|join|login|refresh|logout           ║
// ║  GET  /auth/me                                           ║
// ╚══════════════════════════════════════════════════════════╝
'use strict';
const multer = require('multer');
const cloudinary = require('cloudinary').v2;
cloudinary.config({ cloud_name: process.env.CLOUDINARY_CLOUD_NAME, api_key: process.env.CLOUDINARY_API_KEY, api_secret: process.env.CLOUDINARY_API_SECRET });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const express  = require('express');
const bcrypt   = require('bcryptjs');
const jwt      = require('jsonwebtoken');
const { v4: uuid } = require('uuid');
const db       = require('../db');
const { protect } = require('../middleware/auth');
const { sendOTPEmail, sendWelcomeEmail } = require('../services/email');

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) throw new Error('JWT_SECRET environment variable is required');
const ACCESS_EXP  = '7d';
const REFRESH_EXP = 30 * 24 * 60 * 60; // 30 days in seconds

function genInviteCode() {
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

function signAccess(userId)  { return jwt.sign({ sub: userId }, JWT_SECRET, { expiresIn: ACCESS_EXP }); }
function signRefresh(userId) { return jwt.sign({ sub: userId, type: 'refresh' }, JWT_SECRET, { expiresIn: `${REFRESH_EXP}s` }); }

async function storeRefresh(userId, token) {
  const expiresAt = new Date(Date.now() + REFRESH_EXP * 1000).toISOString();
  await db.run('INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at) VALUES (?,?,?,?)', uuid(), userId, token, expiresAt);
}

// ── POST /auth/register ───────────────────────────────────
router.post('/register', async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password) return res.status(400).json({ error: 'name, email and password required' });
  if (password.length < 6)          return res.status(400).json({ error: 'Password must be at least 6 characters' });

  const exists = await db.get('SELECT id FROM users WHERE email = ?', email.toLowerCase());
  if (exists) return res.status(409).json({ error: 'Email already registered' });

  const familyId  = uuid();
  const userId    = uuid();
  const inviteCode = genInviteCode();
  const passwordHash = bcrypt.hashSync(password, 10);
  const now = new Date().toISOString();
  const trialEnd = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();

  await db.run('INSERT INTO families (id, invite_code, created_at) VALUES (?,?,?)', familyId, inviteCode, now);
  await db.run('INSERT INTO subscriptions (id, family_id, plan, status, trial_end, created_at) VALUES (?,?,?,?,?,?)', uuid(), familyId, 'trial', 'trial', trialEnd, now);
  await db.run('INSERT INTO users (id, family_id, slot, name, email, password_hash, created_at) VALUES (?,?,?,?,?,?,?)', userId, familyId, 'p1', name, email.toLowerCase(), passwordHash, now);

  // Generate OTP for email verification
  const otpCode    = Math.floor(100000 + Math.random() * 900000).toString();
  const linkToken  = uuid().replace(/-/g,'');
  const otpExpires = new Date(Date.now() + 30 * 60 * 1000).toISOString(); // 30 min
  await db.run('INSERT INTO otp_codes (id, user_id, code, method, used, expires_at, created_at) VALUES (?,?,?,?,0,?,?)', uuid(), userId, otpCode, 'email', otpExpires, now);
  await db.run('INSERT INTO otp_codes (id, user_id, code, method, used, expires_at, created_at) VALUES (?,?,?,?,0,?,?)', uuid(), userId, linkToken, 'link', otpExpires, now);

  // Send OTP via email
  sendOTPEmail({ to: email.toLowerCase(), name, otp: otpCode }).catch(e => console.error('[EMAIL]', e));
  console.log(`[REGISTER] OTP for ${email}: ${otpCode}`); // also log for dev
  const accessToken = signAccess(userId);
  const refreshToken = signRefresh(userId);
  storeRefresh(userId, refreshToken);

  res.status(201).json({
    message:      'Registration successful! Please verify your account.',
    requires_verification: true,
    user_id:      userId,
    email:        email.toLowerCase(),
    family_code:  inviteCode,
    otp_expires_in: 900,
    access_token: accessToken,
    refresh_token: refreshToken,
    user: { id: userId, name, email: email.toLowerCase(), slot: 'p1', family_id: familyId },
  });
});

// ── POST /auth/join ───────────────────────────────────────
router.post('/join', async (req, res) => {
  const { name, email, password, family_code } = req.body;
  if (!name || !email || !password || !family_code)
    return res.status(400).json({ error: 'name, email, password, family_code required' });

  const family = await db.get('SELECT * FROM families WHERE invite_code = ?', family_code.toUpperCase());
  if (!family) return res.status(404).json({ error: 'Invalid family code' });

  const sub = await db.get('SELECT * FROM subscriptions WHERE family_id = ?', family.id);
  if (sub?.plan === 'trial') return res.status(403).json({ error: 'Silver or Premium plan required to add Parent 2' });

  const p2exists = await db.get('SELECT id FROM users WHERE family_id = ? AND slot = ?', family.id, 'p2');
  if (p2exists) return res.status(409).json({ error: 'Parent 2 slot already taken for this family' });

  const emailExists = await db.get('SELECT id FROM users WHERE email = ?', email.toLowerCase());
  if (emailExists) return res.status(409).json({ error: 'Email already registered' });

  const userId = uuid();
  const passwordHash = bcrypt.hashSync(password, 10);
  await db.run('INSERT INTO users (id, family_id, slot, name, email, password_hash, created_at) VALUES (?,?,?,?,?,?,?)', userId, family.id, 'p2', name, email.toLowerCase(), passwordHash, new Date().toISOString());

  const accessToken  = signAccess(userId);
  const refreshToken = signRefresh(userId);
  storeRefresh(userId, refreshToken);

  res.status(201).json({
    message: 'Joined family successfully',
    access_token: accessToken,
    refresh_token: refreshToken,
    user: { id: userId, name, email: email.toLowerCase(), slot: 'p2', family_id: family.id },
  });
});

// ── POST /auth/login ──────────────────────────────────────
router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'email and password required' });

  const user = await db.get('SELECT * FROM users WHERE email = ?', email.toLowerCase());
  if (!user) return res.status(401).json({ error: 'Invalid email or password' });

  const valid = bcrypt.compareSync(password, user.password_hash);
  if (!valid) return res.status(401).json({ error: 'Invalid email or password' });

  // Check email verified
  if (!user.email_verified) {
    // Re-generate a fresh OTP so they can verify
    const otpCode   = Math.floor(100000 + Math.random() * 900000).toString();
    const otpExpiry = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    await db.run('UPDATE otp_codes SET used=1 WHERE user_id=? AND used=0', user.id);
    await db.run('INSERT INTO otp_codes (id, user_id, code, method, used, expires_at, created_at) VALUES (?,?,?,?,0,?,?)', uuid(), user.id, otpCode, 'email', otpExpiry, new Date().toISOString());
    console.log(`[LOGIN] Unverified user ${email} — new OTP: ${otpCode}`);
    const accessToken  = signAccess(user.id);
    const refreshToken = signRefresh(user.id);
    storeRefresh(user.id, refreshToken);
    return res.status(403).json({
      error:                    'Account not verified. Please check your email for the code.',
      code:                     'UNVERIFIED',
      requires_verification:    true,
      user_id:                  user.id,
      email:                    user.email,
      access_token:             accessToken,
      refresh_token:            refreshToken,
    });
  }

  const sub = await db.get('SELECT * FROM subscriptions WHERE family_id = ?', user.family_id);
  if (sub?.plan === 'trial' && sub?.status === 'trial') {
    const expired = new Date(sub.trial_end) < new Date();
    if (expired) return res.status(403).json({ error: 'Trial expired. Please upgrade your plan.', code: 'TRIAL_EXPIRED' });
  }

  const family = await db.get('SELECT * FROM families WHERE id=?', user.family_id);
  const accessToken  = signAccess(user.id);
  const refreshToken = signRefresh(user.id);
  storeRefresh(user.id, refreshToken);

  res.json({
    access_token:  accessToken,
    refresh_token: refreshToken,
    user: {
      id:              user.id, name: user.name, email: user.email,
      slot:            user.slot, family_id: user.family_id,
      first_name:      user.first_name, last_name: user.last_name,
      display_name:    user.display_name, phone: user.phone,
      relationship:    user.relationship, country: user.country,
      city:            user.city, state: user.state, zipcode: user.zipcode,
      address:         user.address, dob: user.dob, gender: user.gender,
      language:        user.language,
      profile_complete: !!user.profile_complete,
      email_verified:  !!user.email_verified,
      role:            user.role || 'user',
    },
    family: { invite_code: family?.invite_code, family_name: family?.family_name },
    subscription: sub ? { plan: sub.plan, status: sub.status, trial_end: sub.trial_end, billing_cycle: sub.billing_cycle, billing_date: sub.billing_date } : null,
  });
});

// ── POST /auth/refresh ────────────────────────────────────
router.post('/refresh', async (req, res) => {
  const { refresh_token } = req.body;
  if (!refresh_token) return res.status(400).json({ error: 'refresh_token required' });

  let payload;
  try { payload = jwt.verify(refresh_token, JWT_SECRET); }
  catch { return res.status(401).json({ error: 'Invalid or expired refresh token' }); }

  const stored = await db.get('SELECT * FROM refresh_tokens WHERE token_hash = ? AND user_id = ?', refresh_token, payload.sub);
  if (!stored || new Date(stored.expires_at) < new Date())
    return res.status(401).json({ error: 'Refresh token not found or expired' });

  await db.run('DELETE FROM refresh_tokens WHERE token_hash = ?', refresh_token);

  const user = await db.get('SELECT * FROM users WHERE id = ?', payload.sub);
  const newAccess  = signAccess(user.id);
  const newRefresh = signRefresh(user.id);
  storeRefresh(user.id, newRefresh);

  res.json({ access_token: newAccess, refresh_token: newRefresh });
});

// ── POST /auth/logout ─────────────────────────────────────
router.post('/logout', protect, async (req, res) => {
  const { refresh_token } = req.body;
  if (refresh_token) await db.run('DELETE FROM refresh_tokens WHERE token_hash = ?', refresh_token);
  res.json({ message: 'Logged out successfully' });
});


// ════════════════════════════════════════════════════════════════
//  OTP VERIFICATION  — POST /auth/verify-otp
// ════════════════════════════════════════════════════════════════
router.post('/verify-otp', async (req, res) => {
  const { userId, otp, method } = req.body;
  if (!userId || !otp) return res.status(400).json({ error: 'userId and otp required' });

  const row = await db.get(`SELECT * FROM otp_codes WHERE user_id=? AND code=? AND method=? AND used=0 AND expires_at::timestamptz > NOW()`, [userId, String(otp), method || 'email']);

  if (!row) return res.status(400).json({ error: 'Invalid or expired code. Please request a new one.' });

  // Mark used + mark user verified
  await db.run('UPDATE otp_codes SET used=1 WHERE id=?', [row.id]);
  await db.run('UPDATE users SET email_verified=1, verified_at=? WHERE id=?', [new Date().toISOString(), userId]);

  const user = await db.get('SELECT * FROM users WHERE id=?', userId);
  const sub  = await db.get('SELECT * FROM subscriptions WHERE family_id=?', user.family_id);
  const family = await db.get('SELECT * FROM families WHERE id=?', user.family_id);
  // Send welcome email with family code
  sendWelcomeEmail({ to: user.email, name: user.name, familyCode: family?.invite_code || '' }).catch(()=>{});

  const accessToken  = signAccess(userId);
  const refreshToken = signRefresh(userId);
  storeRefresh(userId, refreshToken);

  res.json({
    message:      'Account verified successfully',
    verified:     true,
    access_token: accessToken,
    refresh_token: refreshToken,
    user:  { id:user.id, name:user.name, email:user.email, slot:user.slot, family_id:user.family_id },
    family:{ invite_code: family.invite_code },
    subscription: { plan:sub.plan, status:sub.status, trial_end:sub.trial_end },
  });
});

// ════════════════════════════════════════════════════════════════
//  VERIFY BY EMAIL LINK  — GET /auth/verify-link?token=xxx
// ════════════════════════════════════════════════════════════════
router.get('/verify-link', async (req, res) => {
  const { token } = req.query;
  if (!token) return res.status(400).json({ error: 'Verification token missing' });

  const row = await db.get(`SELECT * FROM otp_codes WHERE user_id=? AND code=? AND method=? AND used=0 AND expires_at::timestamptz > NOW()`, [userId, String(otp), method || 'email']);

  if (!row) return res.status(400).json({ error: 'Link is invalid or has expired. Please request a new code.' });

  await db.run('UPDATE otp_codes SET used=1 WHERE id=?', row.id);
  await db.run('UPDATE users SET email_verified=1, verified_at=? WHERE id=?', new Date().toISOString(), row.user_id);

  // Redirect to app deep link (adjust scheme for your app)
  res.redirect(`kidsstar://verify-success?userId=${row.user_id}`);
});

// ════════════════════════════════════════════════════════════════
//  RESEND OTP  — POST /auth/resend-otp
// ════════════════════════════════════════════════════════════════
router.post('/resend-otp', async (req, res) => {
  const { userId, method } = req.body;
  if (!userId) return res.status(400).json({ error: 'userId required' });

  const user = await db.get('SELECT * FROM users WHERE id=?', userId);
  if (!user)  return res.status(404).json({ error: 'User not found' });
  if (user.email_verified) return res.status(400).json({ error: 'Account already verified' });

  // Invalidate old codes
  await db.run(`UPDATE otp_codes SET used=1 WHERE user_id=? AND method=? AND used=0`, userId, method || 'email');

  // Generate new 6-digit OTP
  const code    = Math.floor(100000 + Math.random() * 900000).toString();
  const expires = new Date(Date.now() + 15 * 60 * 1000).toISOString(); // 15 min
  await db.run('INSERT INTO otp_codes (id, user_id, code, method, used, expires_at, created_at) VALUES (?,?,?,?,0,?,?)', uuid(), userId, code, method || 'email', expires, new Date().toISOString());

  // In production: send via email (Sendgrid/SES) or SMS (Twilio)
  // For dev: log to console
  console.log(`[OTP] ${method==='sms'?'SMS':'Email'} code for ${user.email}: ${code}`);

  res.json({ message: `Verification code sent to your ${method==='sms'?'phone':'email'}`, expires_in: 900 });
});

// ════════════════════════════════════════════════════════════════
//  PARENT DETAILS  — POST /auth/parent-details  (JWT protected)
// ════════════════════════════════════════════════════════════════
router.post('/parent-details', protect, async (req, res) => {
  const {
    firstName, lastName, displayName, phone, dob, gender, relationship,
    country, city, state: region, zipcode, address, street, timezone, familyName, numChildren, insurance,
    howHeard, language, notifications, newsletter, termsAccepted,
  } = req.body;

  if (!firstName || !lastName)
    return res.status(400).json({ error: 'firstName and lastName are required' });
  if (!termsAccepted)
    return res.status(400).json({ error: 'You must accept the Terms & Privacy Policy' });

  const userId = req.user.id;
  const familyId = req.user.family_id;
  const now = new Date().toISOString();

  // Update user record
  try {
  await db.run(`UPDATE users SET
    first_name=?, last_name=?, display_name=?, phone=?, dob=?, gender=?,
    relationship=?, country=?, city=?, state=?, zipcode=?, address=?, street=?, timezone=?, language=?, insurance=?,
    notifications_enabled=?, newsletter=?, terms_accepted=1, profile_complete=1, updated_at=?
    WHERE id=?`, 
    firstName, lastName, displayName || `${firstName} ${lastName}`,
    phone || null, dob || null, gender || null,
    relationship || null, country || null, city || null, region || null, zipcode || null, address || null, street || null, timezone || null, language || null, insurance || null,
    notifications !== undefined ? (notifications ? 1 : 0) : 1, newsletter ? 1 : 0,
    now, userId
  );
  } catch(dbErr) { console.error('[parent-details DB error]', dbErr); return res.status(500).json({ error: 'DB update failed: ' + dbErr.message }); }

  // Update family name
  if (familyName) {
    await db.run('UPDATE families SET family_name=?, updated_at=? WHERE id=?', familyName, now, familyId);
  }

  // Record analytics
  if (howHeard) {
    await db.run('INSERT INTO user_metadata (user_id, key, value, updated_at) VALUES (?,?,?,?)', userId, 'how_heard', howHeard, now);
  }
  if (numChildren) {
    await db.run('INSERT INTO user_metadata (user_id, key, value, updated_at) VALUES (?,?,?,?)', userId, 'num_children', numChildren, now);
  }

  const updated = await db.get('SELECT * FROM users WHERE id=?', userId);
  const family  = await db.get('SELECT * FROM families WHERE id=?', familyId);

  res.json({
    message:        'Parent details saved',
    profile_complete: true,
    user:   { id:updated.id, first_name:updated.first_name, last_name:updated.last_name, display_name:updated.display_name, phone:updated.phone, relationship:updated.relationship, dob:updated.dob, gender:updated.gender, country:updated.country, city:updated.city, state:updated.state, zipcode:updated.zipcode, address:updated.address, language:updated.language },
    family: { id:family.id, family_name:family.family_name, invite_code:family.invite_code },
  });
});


// ════════════════════════════════════════════════════════════════
//  CHANGE PASSWORD  — POST /auth/change-password  (JWT protected)
// ════════════════════════════════════════════════════════════════
router.post('/change-password', protect, async (req, res) => {
  const { current_password, new_password } = req.body;
  if (!current_password || !new_password)
    return res.status(400).json({ error: 'current_password and new_password required' });
  if (new_password.length < 6)
    return res.status(400).json({ error: 'New password must be at least 6 characters' });

  const user = await db.get('SELECT * FROM users WHERE id=?', req.user.id);
  if (!user) return res.status(404).json({ error: 'User not found' });

  const valid = bcrypt.compareSync(current_password, user.password_hash);
  if (!valid) return res.status(401).json({ error: 'Current password is incorrect' });

  const newHash = bcrypt.hashSync(new_password, 10);
  await db.run('UPDATE users SET password_hash=?, updated_at=? WHERE id=?', newHash, new Date().toISOString(), req.user.id);

  // Invalidate all refresh tokens to force re-login on other devices
  await db.run('DELETE FROM refresh_tokens WHERE user_id=?', req.user.id);

  res.json({ message: 'Password updated successfully. Please log in again on other devices.' });
});

// ════════════════════════════════════════════════════════════════
//  GET /auth/me  — current user + subscription info
// ════════════════════════════════════════════════════════════════
router.get('/me', protect, async (req, res) => {
  const user   = await db.get('SELECT * FROM users WHERE id=?', req.user.id);
  const family = await db.get('SELECT * FROM families WHERE id=?', user.family_id);
  const sub    = await db.get('SELECT * FROM subscriptions WHERE family_id=?', user.family_id);
  const kids   = await db.all('SELECT id, name, emoji, grade FROM kids WHERE family_id=? AND is_active=1', user.family_id);
  if (!user) return res.status(404).json({ error: 'User not found' });

  let trialDaysLeft = null;
  if (sub?.plan === 'trial' && sub?.trial_end) {
    trialDaysLeft = Math.max(0, Math.ceil((new Date(sub.trial_end) - new Date()) / (1000 * 60 * 60 * 24)));
  }

  res.json({
    user: {
      id:             user.id, name:user.name, email:user.email, slot:user.slot,
      first_name:     user.first_name, last_name:user.last_name,
      display_name:   user.display_name, phone:user.phone,
      dob:            user.dob, gender:user.gender, relationship:user.relationship,
      country:        user.country, city:user.city, state:user.state, zipcode:user.zipcode, address:user.address, language:user.language,
      profile_complete: !!user.profile_complete,
      email_verified:   !!user.email_verified,
      avatar:         user.avatar_url,
    },
    family: { invite_code: family?.invite_code, family_name: family?.family_name },
    subscription: sub ? {
      plan: sub.plan, status: sub.status, trial_end: sub.trial_end,
      billing_cycle: sub.billing_cycle, billing_date: sub.billing_date,
      amount: sub.amount, payment_method: sub.payment_method,
      trial_days_left: trialDaysLeft,
    } : null,
    kids,
  });
});




// POST /auth/upload-photo — upload parent profile photo
router.post('/upload-photo', protect, upload.single('photo'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const result = await new Promise((resolve, reject) => {
      cloudinary.uploader.upload_stream(
        { folder: 'zobbykids/parents', public_id: 'parent_' + req.user.id, overwrite: true, resource_type: 'image' },
        (error, result) => error ? reject(error) : resolve(result)
      ).end(req.file.buffer);
    });
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await pool.query('UPDATE users SET profile_photo_url=$1 WHERE id=$2', [result.secure_url, req.user.id]);
    res.json({ success: true, photo_url: result.secure_url });
  } catch(e) { console.error('[upload-photo]', e.message); res.status(500).json({ error: e.message }); }
});

// PUT /auth/update-profile
router.put('/update-profile', protect, async (req, res) => {
  try {
    const { profile_photo_url, avatar_url, display_name } = req.body;
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    
    if (profile_photo_url !== undefined) {
      await pool.query('UPDATE users SET profile_photo_url=$1 WHERE id=$2', [profile_photo_url, req.user.id]);
    }
    if (avatar_url !== undefined) {
      await pool.query('UPDATE users SET avatar_url=$1 WHERE id=$2', [avatar_url, req.user.id]);
    }
    if (display_name !== undefined) {
      await pool.query('UPDATE users SET display_name=$1 WHERE id=$2', [display_name, req.user.id]);
    }
    res.json({ success: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
