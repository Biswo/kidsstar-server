// ╔══════════════════════════════════════════════════════════════════╗
// ║  KidsStar — Super Admin API                                      ║
// ║  Restricted to role=superadmin                                   ║
// ║  © 2025 Biswo Thapa · All Rights Reserved                        ║
// ╚══════════════════════════════════════════════════════════════════╝
const express = require('express');
const router  = express.Router();
const db      = require('../db');
const { requireAuth } = require('../middleware/auth');

// ── Apply JWT auth first, then superadmin guard ───────────────────
router.use(requireAuth);

// ── Superadmin guard ──────────────────────────────────────────────
async function superOnly(req, res, next) {
  if (req.user?.role !== 'superadmin' && req.user?.email !== 'thapa.biswo@gmail.com') {
    return res.status(403).json({ error:'Superadmin access required' });
  }
  next();
}
router.use(superOnly);

// ── In-memory admin config (persisted to a simple JSON in DB settings) ──
async function getAdminConfig() {
  try {
    const row = await db.get("SELECT value FROM admin_settings WHERE key=?", 'config');
    return row ? JSON.parse(row.value) : getDefaultConfig();
  } catch { return getDefaultConfig(); }
}
async function saveAdminConfig(config) {
  const val = JSON.stringify(config);
  const now = new Date().toISOString();
  const r = await db.run("UPDATE admin_settings SET value=?, updated_at=? WHERE key=?", val, now, 'config');
  if (!r || !r.changes) {
    await db.run("INSERT INTO admin_settings (key, value, updated_at) VALUES (?,?,?)", 'config', val, now);
  }
}
async function getDefaultConfig() {
  return {
    pricing: { silver_monthly:'4.99', silver_yearly:'47.99', premium_monthly:'9.99', premium_yearly:'95.99', trial_days:'14' },
    ads: { adsEnabled:true, showOnTrial:true, showOnSilver:true, showOnPremium:false, ads:[] },
    referrals: { min_for_reward:3, reward_days:30 },
    featureFlags: {
      eventTracker: true,   // core — always on
      specialStar:  true,   // core focus module
      medical:      false,
      activity:     false,
      rewards:      false,
      community:    false,
      aiCoach:      false,
      screenTime:   false,
    },
  };
}

// ── GET /admin/stats ──────────────────────────────────────────────
router.get('/stats', async (req, res) => {
  try {
    const [r1,r2,r3,r4,r5] = await Promise.all([
      db.get('SELECT COUNT(*) as cnt FROM families'),
      db.get("SELECT COUNT(*) as cnt FROM subscriptions WHERE plan='premium' AND status='active'"),
      db.get("SELECT COUNT(*) as cnt FROM subscriptions WHERE plan='silver' AND status='active'"),
      db.get("SELECT COUNT(*) as cnt FROM subscriptions WHERE plan='trial'"),
      db.get('SELECT COUNT(*) as cnt FROM referrals'),
    ]);
    const total   = parseInt(r1?.cnt || 0);
    const premium = parseInt(r2?.cnt || 0);
    const silver  = parseInt(r3?.cnt || 0);
    const trial   = parseInt(r4?.cnt || 0);
    const refs    = parseInt(r5?.cnt || 0);
    const mrr     = (premium * 9.99 + silver * 4.99).toFixed(2);
    const arr     = (parseFloat(mrr) * 12).toFixed(2);
    res.json({ total_families:total, premium_count:premium, silver_count:silver, trial_count:trial, monthly_revenue:mrr, annual_revenue:arr, total_referrals:refs, ad_impressions:'0' });
  } catch { res.json({ total_families:0, premium_count:0, silver_count:0, trial_count:0, monthly_revenue:'0', annual_revenue:'0', total_referrals:0, ad_impressions:'0' }); }
});

// ── GET/POST /admin/pricing ───────────────────────────────────────
router.get('/pricing', async (req, res) => {
  const config = await getAdminConfig();
  res.json({ pricing: config.pricing });
});
router.post('/pricing', async (req, res) => {
  const { pricing } = req.body;
  const config = await getAdminConfig();
  config.pricing = { ...config.pricing, ...pricing };
  await saveAdminConfig(config);
  res.json({ success:true, pricing:config.pricing });
});

// ── GET/POST /admin/ads ───────────────────────────────────────────
router.get('/ads', async (req, res) => {
  const config = await getAdminConfig();
  res.json(config.ads);
});
router.post('/ads', async (req, res) => {
  const config = await getAdminConfig();
  config.ads = { ...config.ads, ...req.body };
  await saveAdminConfig(config);
  res.json({ success:true, ...config.ads });
});

// ── GET /admin/users ──────────────────────────────────────────────
router.get('/users', async (req, res) => {
  const limit = Math.min(Number(req.query.limit)||20, 100);
  const users = await db.all(`
    SELECT u.id, u.email, u.display_name as name, u.created_at, s.plan
    FROM users u
    LEFT JOIN subscriptions s ON u.family_id = s.family_id
    ORDER BY u.created_at DESC LIMIT ?
  `, limit);
  res.json({ users });
});

// ── POST /admin/users/:id/plan ────────────────────────────────────
router.post('/users/:id/plan', async (req, res) => {
  const { plan } = req.body;
  if (!['trial','silver','premium'].includes(plan)) return res.status(400).json({ error:'Invalid plan' });
  const user = await db.get('SELECT * FROM users WHERE id=?', req.params.id);
  if (!user) return res.status(404).json({ error:'User not found' });
  await db.run('UPDATE subscriptions SET plan=?, updated_at=? WHERE family_id=?', plan, new Date().toISOString(), user.family_id);
  res.json({ success:true, plan });
});

// ── GET /admin/referrals/stats ─────────────────────────────────────
router.get('/referrals/stats', async (req, res) => {
  const total     = await db.get('SELECT COUNT(*) as cnt FROM referrals')?.cnt || 0;
  const confirmed = await db.get("SELECT COUNT(*) as cnt FROM referrals WHERE status='confirmed'")?.cnt || 0;
  const pending   = await db.get("SELECT COUNT(*) as cnt FROM referrals WHERE status='pending'")?.cnt || 0;
  res.json({ total, confirmed, pending, rewards_given:0 });
});


// ── POST /admin/users/:id/disable ────────────────────────────────
router.post('/users/:id/disable', async (req, res) => {
  const user = await db.get('SELECT * FROM users WHERE id=?', req.params.id);
  if (!user) return res.status(404).json({ error:'User not found' });
  await db.run('UPDATE subscriptions SET status=?, updated_at=? WHERE family_id=?', 'suspended', new Date().toISOString(), user.family_id);
  res.json({ success:true, message:'Account suspended' });
});

// ── POST /admin/users/:id/enable ─────────────────────────────────
router.post('/users/:id/enable', async (req, res) => {
  const user = await db.get('SELECT * FROM users WHERE id=?', req.params.id);
  if (!user) return res.status(404).json({ error:'User not found' });
  await db.run('UPDATE subscriptions SET status=?, updated_at=? WHERE family_id=?', 'active', new Date().toISOString(), user.family_id);
  res.json({ success:true, message:'Account reactivated' });
});

// ── POST /admin/users/:id/extend-trial ───────────────────────────
router.post('/users/:id/extend-trial', async (req, res) => {
  const { days = 7 } = req.body;
  const user = await db.get('SELECT * FROM users WHERE id=?', req.params.id);
  if (!user) return res.status(404).json({ error:'User not found' });
  const sub = await db.get('SELECT * FROM subscriptions WHERE family_id=?', user.family_id);
  const current = new Date(sub?.trial_end || new Date());
  current.setDate(current.getDate() + Number(days));
  await db.run('UPDATE subscriptions SET trial_end=?, status=?, plan=?, updated_at=? WHERE family_id=?', current.toISOString(), 'trial', 'trial', new Date().toISOString(), user.family_id);
  res.json({ success:true, message:`Trial extended by ${days} days`, new_trial_end: current.toISOString() });
});

// ── GET /admin/users/:id ──────────────────────────────────────────
router.get('/users/:id', async (req, res) => {
  const user = await db.get('SELECT u.*, s.plan, s.status as sub_status, s.trial_end FROM users u LEFT JOIN subscriptions s ON u.family_id = s.family_id WHERE u.id=?', req.params.id);
  if (!user) return res.status(404).json({ error:'User not found' });
  const kids = await db.all('SELECT id, name, dob, grade FROM kids WHERE family_id=? AND is_active=1', user.family_id);
  const { password_hash, ...safe } = user;
  res.json({ user: safe, kids });
});

// ── DELETE /admin/users/:id ───────────────────────────────────────
router.delete('/users/:id', async (req, res) => {
  const user = await db.get('SELECT * FROM users WHERE id=?', req.params.id);
  if (!user) return res.status(404).json({ error:'User not found' });
  await db.run('UPDATE users SET email=?, email_verified=0, updated_at=? WHERE id=?', 'deleted_' + user.id + '@deleted.com', new Date().toISOString(), user.id);
  await db.run('UPDATE subscriptions SET status=? WHERE family_id=?', 'cancelled', user.family_id);
  res.json({ success:true, message:'Account deleted' });
});

// ── GET/POST /admin/modules ───────────────────────────────────────
router.get('/modules', async (req, res) => {
  const config = await getAdminConfig();
  const modules = config.modules || getDefaultModules();
  res.json({ modules });
});
router.post('/modules', async (req, res) => {
  const config = await getAdminConfig();
  config.modules = { ...(config.modules || getDefaultModules()), ...req.body };
  await saveAdminConfig(config);
  res.json({ success:true, modules: config.modules });
});

async function getDefaultWings() {
  return {
    events:   { name: 'ZobbyKids Events',   enabled: true,  isDefault: true  },
    autism:   { name: 'ZobbyKids Autism',   enabled: true,  isDefault: false },
    health:   { name: 'ZobbyKids Health',   enabled: false, isDefault: false },
    activity: { name: 'ZobbyKids Activity', enabled: false, isDefault: false },
  };
}

async function getDefaultModules() {
  return {
    activity_tracking: { enabled:true, plans:['trial','silver','premium'] },
    school_points:     { enabled:true, plans:['silver','premium'] },
    health_module:     { enabled:true, plans:['silver','premium'] },
    special_star:      { enabled:true, plans:['silver','premium'] },
    baby_milestones:   { enabled:true, plans:['silver','premium'] },
    daily_routine:     { enabled:true, plans:['trial','silver','premium'] },
    kids_diary:        { enabled:true, plans:['silver','premium'] },
    reports_analytics: { enabled:true, plans:['silver','premium'] },
    data_export:       { enabled:true, plans:['premium'] },
    screen_time:       { enabled:true, plans:['silver','premium'] },
  };
}

// ── GET/POST /admin/wings (product wings; separate from subscription modules) ──
router.get('/wings', async (req, res) => {
  try {
    const config = await getAdminConfig();
    const wings = config.wings || await getDefaultWings();
    res.json({ wings });
  } catch(e) { res.status(500).json({ error: e.message }); }
});
router.post('/wings', async (req, res) => {
  try {
    const config = await getAdminConfig();
    const base = config.wings || await getDefaultWings();
    // Merge incoming wing updates onto existing.
    const incoming = req.body.wings || req.body;
    const merged = { ...base };
    for (const key of Object.keys(incoming)) {
      merged[key] = { ...(base[key]||{}), ...incoming[key] };
    }
    // Enforce exactly one default wing among enabled wings.
    const defaults = Object.keys(merged).filter(k => merged[k].isDefault && merged[k].enabled);
    if (defaults.length === 0) {
      const firstEnabled = Object.keys(merged).find(k => merged[k].enabled);
      if (firstEnabled) merged[firstEnabled].isDefault = true;
    } else if (defaults.length > 1) {
      defaults.slice(1).forEach(k => { merged[k].isDefault = false; });
    }
    config.wings = merged;
    await saveAdminConfig(config);
    res.json({ success: true, wings: config.wings });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ── GET /admin/families ───────────────────────────────────────────
router.get('/families', async (req, res) => {
  const limit = Math.min(Number(req.query.limit)||20, 100);
  const offset = Number(req.query.offset)||0;
  const families = await db.all(`
    SELECT f.id, f.family_name, f.invite_code, f.created_at,
           s.plan, s.status, s.trial_end,
           COUNT(DISTINCT u.id) as parent_count,
           COUNT(DISTINCT k.id) as kid_count
    FROM families f
    LEFT JOIN subscriptions s ON f.id = s.family_id
    LEFT JOIN users u ON f.id = u.family_id
    LEFT JOIN kids k ON f.id = k.family_id AND k.is_active=1
    GROUP BY f.id
    ORDER BY f.created_at DESC
    LIMIT ? OFFSET ?
  `, limit, offset);
  const total = await db.get('SELECT COUNT(*) as cnt FROM families')?.cnt || 0;
  res.json({ families, total, limit, offset });
});

// ── POST /admin/broadcast ─────────────────────────────────────────
router.post('/broadcast', async (req, res) => {
  const { title, message, plan_filter } = req.body;
  if (!title || !message) return res.status(400).json({ error:'title and message required' });
  const id = require('uuid').v4();
  const config = await getAdminConfig();
  if (!config.broadcasts) config.broadcasts = [];
  config.broadcasts.unshift({ id, title, message, plan_filter: plan_filter||'all', sent_at: new Date().toISOString() });
  config.broadcasts = config.broadcasts.slice(0, 50); // keep last 50
  await saveAdminConfig(config);
  res.json({ success:true, message:'Broadcast saved', id });
});

router.get('/broadcasts', async (req, res) => {
  const config = await getAdminConfig();
  res.json({ broadcasts: config.broadcasts || [] });
});


// ── GET/POST /admin/feature-flags ──────────────────────────
router.get('/feature-flags', async (req, res) => {
  try {
    const config = await getAdminConfig();
    res.json({ featureFlags: config.featureFlags || {} });
  } catch(e) { res.status(500).json({ error: e.message }); }
});
router.post('/feature-flags', async (req, res) => {
  try {
    const { featureFlags } = req.body;
    const config = await getAdminConfig();
    config.featureFlags = { ...(config.featureFlags||{}), ...featureFlags };
    await saveAdminConfig(config);
    res.json({ success: true, featureFlags: config.featureFlags });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;

// ── PROMO CODE SYSTEM ─────────────────────────────────────────────

// Create promo_codes table on startup
async function ensurePromoTable() {
  await db.run(`CREATE TABLE IF NOT EXISTS promo_codes (
    id TEXT PRIMARY KEY,
    code TEXT UNIQUE NOT NULL,
    plan TEXT NOT NULL,
    duration_days INTEGER NOT NULL DEFAULT 30,
    created_by TEXT,
    used_by_family_id TEXT,
    used_by_email TEXT,
    used_at TEXT,
    expires_at TEXT,
    created_at TEXT
  )`);
}
ensurePromoTable();

// GET /admin/promo-codes — list all promo codes
router.get('/promo-codes', async (req, res) => {
  try {
    const codes = await db.all('SELECT * FROM promo_codes ORDER BY created_at DESC');
    res.json({ codes });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /admin/promo-codes — generate a new promo code
router.post('/promo-codes', async (req, res) => {
  try {
    const { plan, duration_days = 30, email } = req.body;
    if (!['silver','premium'].includes(plan))
      return res.status(400).json({ error: 'Plan must be silver or premium' });

    const { v4: uuidv4 } = require('uuid');
    const id   = uuidv4();
    const code = 'ZK' + Math.random().toString(36).substring(2,8).toUpperCase();
    const now  = new Date().toISOString();
    const exp  = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();

    await db.run(
      `INSERT INTO promo_codes (id,code,plan,duration_days,created_by,expires_at,created_at)
       VALUES (?,?,?,?,?,?,?)`,
      id, code, plan, duration_days, req.user.id, exp, now
    );

    // Send email if provided
    if (email) {
      const planName = plan === 'premium' ? 'Premium' : 'Silver';
      const { sendOTPEmail } = require('../services/email');
      await sendOTPEmail(email, code, `Your ZobbyKids ${planName} Promo Code`);
    }

    res.status(201).json({ code, plan, duration_days, expires_at: exp });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /admin/users-full — user list with member since + plan
router.get('/users-full', async (req, res) => {
  try {
    const users = await db.all(`
      SELECT u.id, u.email, u.display_name as name, u.first_name, u.last_name,
             u.created_at, u.role, s.plan, s.status, s.trial_end,
             f.invite_code, f.id as family_id
      FROM users u
      LEFT JOIN subscriptions s ON u.family_id = s.family_id
      LEFT JOIN families f ON u.family_id = f.id
      ORDER BY u.created_at DESC
    `);
    res.json({ users });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
