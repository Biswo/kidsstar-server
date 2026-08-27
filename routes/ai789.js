// server/routes/ai789.js — AI-7/8/9 Routes
'use strict';
const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const { parseFamilyDescription } = require('../services/registrationParser');
const { getStarterActivities } = require('../services/starterActivities');
const { generateSmartNotification } = require('../services/smartNotifications');

// AI-7: Registration Parser — NO AUTH (runs before account exists)
// POST /api/register/parse-family  { text: "I have two kids..." }
router.post('/register/parse-family', async (req, res) => {
  try {
    const { text } = req.body;
    if (!text || typeof text !== 'string' || text.length < 3) {
      return res.status(400).json({ error: 'Please provide a description of your family.' });
    }
    if (text.length > 1000) {
      return res.status(400).json({ error: 'Description too long.' });
    }
    const result = await parseFamilyDescription(text);
    res.json(result);
  } catch (err) {
    console.error('[AI-7]', err.message);
    res.status(500).json({ error: err.message });
  }
});

// AI-8: Starter Activity Suggestions — requires auth (kid must already exist)
// GET /api/kids/:kidId/starter-activities?refresh=true
router.get('/kids/:kidId/starter-activities', requireAuth, async (req, res) => {
  try {
    const result = await getStarterActivities(req.params.kidId, req.query.refresh === 'true');
    res.json(result);
  } catch (err) {
    console.error('[AI-8]', err.message);
    res.status(500).json({ error: err.message });
  }
});

// AI-9: Smart Notification Text — requires auth, used internally by notification triggers
// POST /api/notifications/smart-text  { kidId, type, context }
router.post('/notifications/smart-text', requireAuth, async (req, res) => {
  try {
    const { kidId, type, context } = req.body;
    if (!kidId || !type) return res.status(400).json({ error: 'kidId and type are required' });
    const result = await generateSmartNotification(kidId, type, context || {});
    res.json(result);
  } catch (err) {
    console.error('[AI-9]', err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
