// server/routes/ai.js — AI Module Routes (AI-1, AI-3, AI-6)
// Mount in server.js: app.use('/api', require('./routes/ai'));

const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth'); // adjust path
const { getRecommendations } = require('../services/recommender');
const { computeCDS } = require('../services/cdsEngine');
const { getCoachingTips } = require('../services/nlpCoach');

// ── AI-1: Smart Activity Recommendations ──────────────────────────────────────
// GET /api/recommendations/activities/:kidId
// Plan gate: Trial+
router.get('/recommendations/activities/:kidId', requireAuth, async (req, res) => {
  try {
    const { kidId } = req.params;
    const result = await getRecommendations(kidId);
    res.json(result);
  } catch (err) {
    console.error('[AI-1] Recommender error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── AI-3: Child Development Score ─────────────────────────────────────────────
// GET /api/kids/:kidId/cds
// Plan gate: Silver+
// Query params: ?refresh=true to bypass cache, ?days=30 to change period
router.get('/kids/:kidId/cds', requireAuth, async (req, res) => {
  try {
    const { kidId } = req.params;
    const forceRefresh = req.query.refresh === 'true';
    const days = parseInt(req.query.days) || 30;
    const result = await computeCDS(kidId, { days, forceRefresh });
    res.json(result);
  } catch (err) {
    console.error('[AI-3] CDS error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── AI-6: NLP Coach (Claude API) ──────────────────────────────────────────────
// GET /api/coach/:kidId
// Plan gate: Silver+
// Query param: ?refresh=true to bypass 24hr cache
router.get('/coach/:kidId', requireAuth, async (req, res) => {
  try {
    const { kidId } = req.params;
    const forceRefresh = req.query.refresh === 'true';
    const result = await getCoachingTips(kidId, forceRefresh);
    res.json(result);
  } catch (err) {
    console.error('[AI-6] NLP Coach error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
