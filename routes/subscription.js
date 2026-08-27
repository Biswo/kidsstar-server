// ╔══════════════════════════════════════════════════════════╗
// ║  KidsStar — Subscription Routes                          ║
// ╚══════════════════════════════════════════════════════════╝
'use strict';
const express = require('express');
const { v4: uuid } = require('uuid');
const db = require('../db');
const { protect } = require('../middleware/auth');

const router = express.Router();

const PLANS = {
  silver:  { monthly: 4.99,  yearly: 47.99  },
  premium: { monthly: 9.99, yearly: 95.99 },
};

// GET /subscription/plans — public
router.get('/plans', (_req, res) => {
  res.json({
    plans: [
      { id: 'trial',   name: 'Trial',   price_monthly: 0,    price_yearly: 0,     max_kids: 1,        parents: 1, features: ['27 default activities','Daily log (7 days)'] },
      { id: 'silver',  name: 'Silver',  price_monthly: 4.99, price_yearly: 47.99, max_kids: 2,        parents: 2, features: ['Custom activities','School points (daily)','Monthly report','15-day evaluation'] },
      { id: 'premium', name: 'Premium', price_monthly: 9.99, price_yearly: 95.99, max_kids: 'unlimited', parents: 2, features: ['Unlimited children','All school award types','Full analytics','Data export (CSV/JSON)','Priority support'] },
    ],
  });
});

// GET /subscription
router.get('/', protect, async (req, res) => {
  const sub = await db.get('SELECT * FROM subscriptions WHERE family_id = ?', req.user.family_id);
  if (!sub) return res.status(404).json({ error: 'Subscription not found' });
  let trialDaysLeft = null;
  if (sub.plan === 'trial' && sub.trial_end) {
    trialDaysLeft = Math.max(0, Math.ceil((new Date(sub.trial_end) - Date.now()) / 86400000));
  }
  res.json({ ...sub, trial_days_left: trialDaysLeft });
});

// POST /subscription/upgrade  — supports all payment methods
router.post('/upgrade', protect, async (req, res) => {
  const {
    plan,
    billing_cycle = 'monthly',
    payment_method,          // card | apple_pay | google_pay | paypal | wallet
    amount: clientAmount,
    payment_ref: clientRef,
  } = req.body;

  if (!['silver', 'premium'].includes(plan))
    return res.status(400).json({ error: 'plan must be silver or premium' });
  if (!['monthly', 'yearly'].includes(billing_cycle))
    return res.status(400).json({ error: 'billing_cycle must be monthly or yearly' });

  const VALID_METHODS = ['card', 'apple_pay', 'google_pay', 'paypal', 'wallet'];
  if (payment_method && !VALID_METHODS.includes(payment_method))
    return res.status(400).json({ error: `payment_method must be one of: ${VALID_METHODS.join(', ')}` });

  const amount    = PLANS[plan][billing_cycle];
  const now       = new Date();
  const nowISO    = now.toISOString();
  const nextDate  = new Date(now);
  if (billing_cycle === 'monthly') nextDate.setMonth(nextDate.getMonth() + 1);
  else                             nextDate.setFullYear(nextDate.getFullYear() + 1);

  // Payment ref — in prod, this comes from Stripe/PayPal webhook confirmation
  const paymentRef = clientRef || `${(payment_method||'DEMO').toUpperCase()}_${uuid().slice(0,8).toUpperCase()}`;

  // ── Payment gateway routing (production hooks) ──
  // apple_pay  → Stripe Apple Pay domain verification + PaymentSheet
  // google_pay → Stripe Google Pay / Google Pay API
  // paypal     → PayPal Orders API v2 (create + capture)
  // card       → Stripe PaymentIntent + 3DS confirmation
  // wallet     → Stripe digital wallet token
  // All return a payment_intent_id / order_id stored as payment_ref

  await db.run(`UPDATE subscriptions SET
    plan=?, status='active', billing_cycle=?, amount=?, billing_date=?,
    payment_method=?, updated_at=? WHERE family_id=?`, plan, billing_cycle, amount, nextDate.toISOString(), payment_method || 'card', nowISO, req.user.family_id);

  await db.run(`INSERT INTO billing_history
    (id, family_id, amount, date, status, payment_ref, payment_method, plan, billing_cycle)
    VALUES (?,?,?,?,?,?,?,?,?)`, uuid(), req.user.family_id, amount, nowISO, 'paid', paymentRef, payment_method || 'card', plan, billing_cycle);

  const updated = await db.get('SELECT * FROM subscriptions WHERE family_id=?', req.user.family_id);
  res.json({
    message:      `Upgraded to ${plan} (${billing_cycle}) successfully`,
    payment_method: payment_method || 'card',
    payment_ref:  paymentRef,
    amount:       amount,
    next_billing: nextDate.toISOString(),
    subscription: updated,
  });
});

// POST /subscription/cancel
router.post('/cancel', protect, async (req, res) => {
  const sub = await db.get('SELECT * FROM subscriptions WHERE family_id = ?', req.user.family_id);
  if (!sub || sub.plan === 'trial') return res.status(400).json({ error: 'No active paid subscription to cancel' });
  await db.run("UPDATE subscriptions SET status='cancelled', updated_at=? WHERE family_id=?", new Date().toISOString(), req.user.family_id);
  res.json({ message: 'Subscription cancelled. Active until end of billing period.', billing_end: sub.billing_date });
});

// GET /subscription/billing
router.get('/billing', protect, async (req, res) => {
  const rows = await db.all('SELECT * FROM billing_history WHERE family_id = ? ORDER BY date DESC', req.user.family_id);
  res.json({ billing_history: rows });
});

// GET /subscription/feature-flags — read-only flags for ALL logged-in users.
// Returns ONLY the featureFlags object, never other admin config.
router.get('/feature-flags', protect, async (req, res) => {
  try {
    const row = await db.get("SELECT value FROM admin_settings WHERE key=?", 'config');
    const config = row ? JSON.parse(row.value) : {};
    const defaults = {
      eventTracker: true, specialStar: true,
      medical: false, activity: false, rewards: false,
      community: false, aiCoach: false, screenTime: false,
    };
    res.json({ featureFlags: { ...defaults, ...(config.featureFlags || {}) } });
  } catch(e) {
    // On any error, fail safe to defaults so the app still renders.
    res.json({ featureFlags: {
      eventTracker: true, specialStar: true,
      medical: false, activity: false, rewards: false,
      community: false, aiCoach: false, screenTime: false,
    }});
  }
});

// GET /subscription/wings — read-only product wings for ALL logged-in users.
router.get('/wings', protect, async (req, res) => {
  const defaults = {
    events:   { name: 'ZobbyKids Events',   enabled: true,  isDefault: true  },
    autism:   { name: 'ZobbyKids Autism',   enabled: true,  isDefault: false },
    health:   { name: 'ZobbyKids Health',   enabled: false, isDefault: false },
    activity: { name: 'ZobbyKids Activity', enabled: false, isDefault: false },
  };
  try {
    const row = await db.get("SELECT value FROM admin_settings WHERE key=?", 'config');
    const config = row ? JSON.parse(row.value) : {};
    res.json({ wings: config.wings || defaults });
  } catch(e) {
    res.json({ wings: defaults });
  }
});

module.exports = router;

// ── APPLY PROMO CODE ──────────────────────────────────────────────
router.post('/apply-promo', protect, async (req, res) => {
  try {
    const { code } = req.body;
    if (!code) return res.status(400).json({ error: 'Promo code required' });

    const promo = await db.get(
      'SELECT * FROM promo_codes WHERE code=? AND used_by_family_id IS NULL',
      code.toUpperCase()
    );
    if (!promo) return res.status(404).json({ error: 'Invalid or already used promo code' });

    // Check expiry
    if (promo.expires_at && new Date(promo.expires_at) < new Date())
      return res.status(400).json({ error: 'Promo code has expired' });

    const familyId = req.user.family_id;
    const now      = new Date().toISOString();
    const periodEnd = new Date(Date.now() + promo.duration_days * 24 * 60 * 60 * 1000).toISOString();

    // Update subscription
    await db.run(
      `UPDATE subscriptions SET plan=?, status='active', current_period_end=?, updated_at=?
       WHERE family_id=?`,
      promo.plan, periodEnd, now, familyId
    );

    // Mark promo as used
    await db.run(
      `UPDATE promo_codes SET used_by_family_id=?, used_by_email=?, used_at=? WHERE id=?`,
      familyId, req.user.email, now, promo.id
    );

    const planName = promo.plan === 'premium' ? 'Premium' : 'Silver';
    res.json({
      success: true,
      plan: promo.plan,
      plan_name: planName,
      duration_days: promo.duration_days,
      period_end: periodEnd,
      message: `Congratulations! You are now a ${planName} member!`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});
