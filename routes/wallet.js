// ╔══════════════════════════════════════════════════════════════╗
// ║  ZobbyKids — Wallet & Rewards Routes v1.0                    ║
// ║  Points → Wallet → Rewards → Redemptions                     ║
// ╚══════════════════════════════════════════════════════════════╝
'use strict';
const express = require('express');
const { v4: uuid } = require('uuid');
const db = require('../db');
const { protect } = require('../middleware/auth');
const { requirePlan } = require('../middleware/planCheck');

const router = express.Router();
router.use(protect);

// ── GET /wallet/:kidId ────────────────────────────────────────────────────────
// Kid wallet: balance, lifetime, recent transactions
router.get('/:kidId', async (req, res) => {
  const { kidId } = req.params;
  const { limit = 20, offset = 0 } = req.query;

  const [points, transactions, settings] = await Promise.all([
    db.get('SELECT * FROM kid_points WHERE kid_id=?', kidId),
    db.all(
      `SELECT * FROM wallet_transactions WHERE kid_id=? ORDER BY created_at DESC LIMIT ? OFFSET ?`,
      kidId, parseInt(limit), parseInt(offset)
    ),
    db.get('SELECT * FROM wallet_settings WHERE family_id=?', req.user.family_id)
      .catch(() => null),
  ]);

  const kp = points || { total_points:0, lifetime_points:0, wallet_balance:0, streak:0 };
  res.json({
    wallet: {
      kid_id:          kidId,
      wallet_balance:  kp.wallet_balance  || kp.total_points || 0,
      lifetime_points: kp.lifetime_points || kp.total_points || 0,
      total_points:    kp.total_points    || 0,
      streak:          kp.streak          || 0,
      today_earned:    kp.today_earned    || 0,
      today_lost:      kp.today_lost      || 0,
    },
    transactions,
    settings: settings || {
      points_to_dollars: 0.01,
      points_per_minute: 1,
      auto_convert: 0,
      daily_cap: 100,
      bonus_streak_days: 7,
      bonus_multiplier: 1.5,
    },
  });
});

// ── GET /wallet/:kidId/summary ────────────────────────────────────────────────
// Quick summary for dashboard widgets
router.get('/:kidId/summary', async (req, res) => {
  const kp = await db.get('SELECT * FROM kid_points WHERE kid_id=?', req.params.kidId);
  const pending = await db.all(
    "SELECT COUNT(*) as cnt FROM reward_redemptions WHERE kid_id=? AND status='pending'",
    req.params.kidId
  );
  res.json({
    wallet_balance:  kp?.wallet_balance  || 0,
    lifetime_points: kp?.lifetime_points || 0,
    today_earned:    kp?.today_earned    || 0,
    streak:          kp?.streak          || 0,
    pending_rewards: parseInt(pending[0]?.cnt || 0),
  });
});

// ── POST /wallet/:kidId/adjust ────────────────────────────────────────────────
// Admin/parent manual adjustment (bonus, correction)
router.post('/:kidId/adjust', async (req, res) => {
  const { points, description, type = 'adjustment' } = req.body;
  if (!points || !description) return res.status(400).json({ error: 'points and description required' });

  const kp = await db.get('SELECT * FROM kid_points WHERE kid_id=?', req.params.kidId);
  if (!kp) return res.status(404).json({ error: 'Kid points not found' });

  const pts = parseInt(points);
  const newBalance = Math.max(0, (kp.wallet_balance || 0) + pts);
  const newLifetime = pts > 0 ? (kp.lifetime_points || 0) + pts : (kp.lifetime_points || 0);

  await db.run(
    `UPDATE kid_points SET
      wallet_balance=?, lifetime_points=?,
      total_points=GREATEST(0, total_points+?),
      updated_at=NOW()
     WHERE kid_id=?`,
    newBalance, newLifetime, pts, req.params.kidId
  );

  const txId = uuid();
  await db.run(
    `INSERT INTO wallet_transactions (id,kid_id,family_id,type,points,balance_after,description,created_by,created_at)
     VALUES (?,?,?,?,?,?,?,?,NOW())`,
    txId, req.params.kidId, req.user.family_id,
    type, pts, newBalance, description, req.user.slot || 'p1'
  );

  res.json({ wallet_balance: newBalance, lifetime_points: newLifetime, transaction_id: txId });
});

// ── GET /wallet/catalog ────────────────────────────────────────────────────────
// Get reward catalog (defaults + family custom)
router.get('/catalog/list', async (req, res) => {
  const { kid_id, tier } = req.query;
  let query = `
    SELECT * FROM reward_catalog
    WHERE (is_default=1 OR family_id=?)
    AND (kid_id IS NULL OR kid_id=?)
    AND enabled=1
    ${tier ? 'AND tier=?' : ''}
    ORDER BY cost_points ASC
  `;
  const params = tier
    ? [req.user.family_id, kid_id||null, tier]
    : [req.user.family_id, kid_id||null];

  const rewards = await db.all(query, ...params);
  res.json({ rewards });
});

// ── POST /wallet/catalog ───────────────────────────────────────────────────────
// Add custom reward to catalog (premium parents)
router.post('/catalog/add', requirePlan('silver'), async (req, res) => {
  const { title, description, icon, cost_points, tier, reward_type, kid_id } = req.body;
  if (!title || !cost_points) return res.status(400).json({ error: 'title and cost_points required' });

  const tierVal = tier || (cost_points <= 100 ? 'small' : cost_points <= 500 ? 'medium' : 'large');
  const id = uuid();
  await db.run(
    `INSERT INTO reward_catalog
      (id,family_id,kid_id,title,description,icon,cost_points,tier,reward_type,is_default,enabled,created_by,created_at)
     VALUES (?,?,?,?,?,?,?,?,?,0,1,?,NOW())`,
    id, req.user.family_id, kid_id||null, title, description||'',
    icon||'reward-custom', parseInt(cost_points), tierVal,
    reward_type||'privilege', req.user.slot||'p1'
  );
  res.status(201).json({ reward: await db.get('SELECT * FROM reward_catalog WHERE id=?', id) });
});

// ── PUT /wallet/catalog/:id ────────────────────────────────────────────────────
router.put('/catalog/:id', async (req, res) => {
  const r = await db.get('SELECT * FROM reward_catalog WHERE id=? AND family_id=? AND is_default=0',
    req.params.id, req.user.family_id);
  if (!r) return res.status(404).json({ error: 'Custom reward not found' });
  const { title, description, icon, cost_points, tier, enabled } = req.body;
  await db.run(
    `UPDATE reward_catalog SET
      title=COALESCE(?,title), description=COALESCE(?,description),
      icon=COALESCE(?,icon), cost_points=COALESCE(?,cost_points),
      tier=COALESCE(?,tier), enabled=COALESCE(?,enabled)
     WHERE id=?`,
    title, description, icon, cost_points, tier, enabled, req.params.id
  );
  res.json({ reward: await db.get('SELECT * FROM reward_catalog WHERE id=?', req.params.id) });
});

// ── DELETE /wallet/catalog/:id ────────────────────────────────────────────────
router.delete('/catalog/:id', async (req, res) => {
  const r = await db.get('SELECT * FROM reward_catalog WHERE id=? AND family_id=? AND is_default=0',
    req.params.id, req.user.family_id);
  if (!r) return res.status(404).json({ error: 'Custom reward not found' });
  await db.run('DELETE FROM reward_catalog WHERE id=?', req.params.id);
  res.json({ message: 'Reward deleted' });
});

// ── POST /wallet/:kidId/redeem ────────────────────────────────────────────────
// Kid requests to redeem a reward
router.post('/:kidId/redeem', async (req, res) => {
  const { reward_id, notes } = req.body;
  if (!reward_id) return res.status(400).json({ error: 'reward_id required' });

  const [reward, kp] = await Promise.all([
    db.get('SELECT * FROM reward_catalog WHERE id=? AND enabled=1', reward_id),
    db.get('SELECT * FROM kid_points WHERE kid_id=?', req.params.kidId),
  ]);

  if (!reward) return res.status(404).json({ error: 'Reward not found' });
  const balance = kp?.wallet_balance || 0;
  if (balance < reward.cost_points)
    return res.status(400).json({
      error: 'Insufficient balance',
      needed: reward.cost_points,
      have: balance,
      shortfall: reward.cost_points - balance,
    });

  // Create redemption request (pending parent approval)
  const id = uuid();
  await db.run(
    `INSERT INTO reward_redemptions
      (id,kid_id,family_id,reward_id,reward_title,cost_points,status,requested_at,notes)
     VALUES (?,?,?,?,?,?,'pending',NOW(),?)`,
    id, req.params.kidId, req.user.family_id,
    reward_id, reward.title, reward.cost_points, notes||''
  );

  res.status(201).json({
    redemption_id: id,
    status: 'pending',
    message: 'Reward requested — waiting for parent approval',
    reward: { title: reward.title, cost: reward.cost_points },
    current_balance: balance,
  });
});

// ── POST /wallet/redemptions/:id/approve ─────────────────────────────────────
// Parent approves reward redemption — deducts from wallet
router.post('/redemptions/:id/approve', async (req, res) => {
  const red = await db.get("SELECT * FROM reward_redemptions WHERE id=? AND status='pending'", req.params.id);
  if (!red) return res.status(404).json({ error: 'Pending redemption not found' });

  const kp = await db.get('SELECT * FROM kid_points WHERE kid_id=?', red.kid_id);
  const balance = kp?.wallet_balance || 0;
  if (balance < red.cost_points)
    return res.status(400).json({ error: 'Insufficient balance', balance, needed: red.cost_points });

  const newBalance = balance - red.cost_points;

  // Deduct from wallet
  await db.run(
    'UPDATE kid_points SET wallet_balance=?, updated_at=NOW() WHERE kid_id=?',
    newBalance, red.kid_id
  );

  // Mark as approved
  await db.run(
    "UPDATE reward_redemptions SET status='approved', approved_by=?, approved_at=NOW() WHERE id=?",
    req.user.slot || 'p1', req.params.id
  );

  // Record transaction
  await db.run(
    `INSERT INTO wallet_transactions (id,kid_id,family_id,type,points,balance_after,description,reward_id,created_by,created_at)
     VALUES (?,?,?,'spend',?,?,?,?,?,NOW())`,
    uuid(), red.kid_id, req.user.family_id,
    -red.cost_points, newBalance,
    'Reward: ' + red.reward_title, red.reward_id,
    req.user.slot || 'p1'
  );

  res.json({
    message: 'Reward approved',
    new_balance: newBalance,
    deducted: red.cost_points,
    reward: red.reward_title,
  });
});

// ── POST /wallet/redemptions/:id/reject ──────────────────────────────────────
router.post('/redemptions/:id/reject', async (req, res) => {
  const red = await db.get("SELECT * FROM reward_redemptions WHERE id=? AND status='pending'", req.params.id);
  if (!red) return res.status(404).json({ error: 'Pending redemption not found' });
  await db.run(
    "UPDATE reward_redemptions SET status='rejected', approved_by=?, approved_at=NOW(), notes=? WHERE id=?",
    req.user.slot||'p1', req.body.reason||'', req.params.id
  );
  res.json({ message: 'Reward rejected', redemption_id: req.params.id });
});

// ── GET /wallet/:kidId/redemptions ────────────────────────────────────────────
router.get('/:kidId/redemptions', async (req, res) => {
  const { status } = req.query;
  const redemptions = await db.all(
    `SELECT rr.*, rc.icon, rc.tier, rc.description as reward_description
     FROM reward_redemptions rr
     LEFT JOIN reward_catalog rc ON rr.reward_id = rc.id
     WHERE rr.kid_id=? ${status ? 'AND rr.status=?' : ''}
     ORDER BY rr.requested_at DESC`,
    ...(status ? [req.params.kidId, status] : [req.params.kidId])
  );
  res.json({ redemptions });
});

// ── GET /wallet/family/redemptions ────────────────────────────────────────────
// All pending redemptions across family (for parent dashboard)
router.get('/family/pending', async (req, res) => {
  const redemptions = await db.all(
    `SELECT rr.*, k.name as kid_name, k.photo_url, rc.icon, rc.tier
     FROM reward_redemptions rr
     LEFT JOIN kids k ON rr.kid_id = k.id
     LEFT JOIN reward_catalog rc ON rr.reward_id = rc.id
     WHERE rr.family_id=? AND rr.status='pending'
     ORDER BY rr.requested_at DESC`,
    req.user.family_id
  );
  res.json({ redemptions });
});

// ── GET /wallet/settings ──────────────────────────────────────────────────────
router.get('/settings/get', async (req, res) => {
  const settings = await db.get('SELECT * FROM wallet_settings WHERE family_id=?', req.user.family_id)
    .catch(() => null);
  res.json({ settings: settings || {
    points_to_dollars: 0.01,
    points_per_minute: 1,
    auto_convert: 0,
    daily_cap: 100,
    bonus_streak_days: 7,
    bonus_multiplier: 1.5,
  }});
});

// ── PUT /wallet/settings ──────────────────────────────────────────────────────
router.put('/settings/update', async (req, res) => {
  const { points_to_dollars, points_per_minute, auto_convert, daily_cap, bonus_streak_days, bonus_multiplier } = req.body;
  const existing = await db.get('SELECT id FROM wallet_settings WHERE family_id=?', req.user.family_id).catch(()=>null);
  if (existing) {
    await db.run(
      `UPDATE wallet_settings SET
        points_to_dollars=COALESCE(?,points_to_dollars),
        points_per_minute=COALESCE(?,points_per_minute),
        auto_convert=COALESCE(?,auto_convert),
        daily_cap=COALESCE(?,daily_cap),
        bonus_streak_days=COALESCE(?,bonus_streak_days),
        bonus_multiplier=COALESCE(?,bonus_multiplier),
        updated_at=NOW()
       WHERE family_id=?`,
      points_to_dollars, points_per_minute, auto_convert,
      daily_cap, bonus_streak_days, bonus_multiplier, req.user.family_id
    );
  } else {
    await db.run(
      `INSERT INTO wallet_settings (id,family_id,points_to_dollars,points_per_minute,auto_convert,daily_cap,bonus_streak_days,bonus_multiplier)
       VALUES (?,?,?,?,?,?,?,?)`,
      uuid(), req.user.family_id,
      points_to_dollars||0.01, points_per_minute||1,
      auto_convert||0, daily_cap||100,
      bonus_streak_days||7, bonus_multiplier||1.5
    );
  }
  res.json({ message: 'Wallet settings updated' });
});

module.exports = router;
