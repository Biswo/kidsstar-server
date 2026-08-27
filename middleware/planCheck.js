// ╔══════════════════════════════════════════════════════════╗
// ║  KidsStar — Plan Enforcement Middleware                  ║
// ║  Checks subscription before every protected feature      ║
// ╚══════════════════════════════════════════════════════════╝
'use strict';
const db = require('../db');

const PLAN_ORDER = { trial: 0, silver: 1, premium: 2 };

/**
 * requirePlan('silver') — route only accessible on Silver or higher
 * requirePlan('premium') — route only accessible on Premium
 */
function requirePlan(minPlan) {
  return async (req, res, next) => {
    const sub = await db.get('SELECT * FROM subscriptions WHERE family_id = ?', req.user.family_id);
    if (!sub) return res.status(403).json({ error: 'No active subscription found', code: 'NO_SUBSCRIPTION' });

    // Check trial expiry
    if (sub.plan === 'trial' && sub.status === 'trial') {
      if (new Date(sub.trial_end) < new Date()) {
        return res.status(403).json({ error: 'Trial expired. Please upgrade your plan.', code: 'TRIAL_EXPIRED' });
      }
    }

    const userLevel = PLAN_ORDER[sub.plan] ?? -1;
    const reqLevel  = PLAN_ORDER[minPlan]  ?? 99;

    if (userLevel < reqLevel) {
      return res.status(403).json({
        error: `This feature requires ${minPlan} plan or higher`,
        code:  'PLAN_INSUFFICIENT',
        current_plan: sub.plan,
        required_plan: minPlan,
      });
    }
    req.subscription = sub;
    next();
  };
}

/**
 * Attach subscription to req without blocking (for conditional logic inside routes)
 */
async function attachPlan(req, res, next) {
  const sub = await db.get('SELECT * FROM subscriptions WHERE family_id = ?', req.user.family_id);
  req.subscription = sub || null;
  next();
}

/**
 * Check child count limit before adding a new child
 */
async function checkKidLimit(req, res, next) {
  const sub = await db.get('SELECT plan FROM subscriptions WHERE family_id = ?', req.user.family_id);
  if (!sub) return res.status(403).json({ error: 'No active subscription', code: 'NO_SUBSCRIPTION' });

  const limits = { trial: 1, silver: 2, premium: Infinity };
  const max    = limits[sub.plan] ?? 1;
  const countRow = await db.get('SELECT COUNT(*) as c FROM kids WHERE family_id = ? AND is_active = 1', req.user.family_id);
  const count = countRow?.c || 0;

  if (count >= max) {
    return res.status(403).json({
      error: `Your ${sub.plan} plan allows ${max === Infinity ? 'unlimited' : max} child${max === 1 ? '' : 'ren'}. Please upgrade to add more.`,
      code: 'KID_LIMIT_REACHED',
      limit: max,
      current: count,
    });
  }
  next();
}

module.exports = { requirePlan, attachPlan, checkKidLimit };
