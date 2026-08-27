// server/services/smartNotifications.js — AI-9 Smart Notification Text
'use strict';
const db = require('../db');

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';

// Generates warm, natural notification text using existing CDS/recommender data.
// Heavily cached by cache_key to avoid excess API calls — most notifications
// reuse the same underlying pattern (e.g. "daily reminder for kid X") within 24hrs.
async function generateSmartNotification(kidId, notificationType, context = {}) {
  // notificationType examples: 'daily_reminder', 'streak_at_risk', 'milestone_reached', 'inactivity_nudge'
  const cacheKey = `${kidId}:${notificationType}:${context.date || new Date().toISOString().slice(0,10)}`;

  const cached = await db.get(
    'SELECT notification_text FROM smart_notification_cache WHERE cache_key = ? AND cache_expires_at > ?',
    cacheKey, new Date().toISOString()
  );
  if (cached) return { text: cached.notification_text, from_cache: true };

  const kid = await db.get('SELECT id, name FROM kids WHERE id = ?', kidId);
  if (!kid) throw new Error('Kid not found');

  // Pull latest CDS for context (reuses AI-3 data, no extra cost)
  const cds = await db.get(
    'SELECT cds_score, grade FROM cds_snapshots WHERE kid_id = ? ORDER BY date DESC LIMIT 1',
    kidId
  );

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY not set');

  const TYPE_INSTRUCTIONS = {
    daily_reminder: 'Write a short, friendly push notification reminding the parent to log today\'s activities for their child. Under 15 words.',
    streak_at_risk: 'Write a short, encouraging push notification telling the parent their child\'s activity streak is about to break today. Under 15 words.',
    milestone_reached: 'Write a short, celebratory push notification telling the parent their child just hit a points or activity milestone. Under 15 words.',
    inactivity_nudge: 'Write a short, warm (not guilt-inducing) push notification nudging the parent back after a few days of no activity logs. Under 15 words.',
  };

  const instruction = TYPE_INSTRUCTIONS[notificationType] || TYPE_INSTRUCTIONS.daily_reminder;

  const response = await fetch(ANTHROPIC_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-6',
      max_tokens: 60,
      system: `You write push notification copy for ZobbyKids, a family activity tracking app. ${instruction} Return ONLY the notification text, no quotes, no explanation.`,
      messages: [{
        role: 'user',
        content: `Child name: ${kid.name}. ${cds ? `Current development score: ${cds.cds_score}/100 (${cds.grade}).` : ''} ${context.extra || ''}`,
      }],
    }),
  });

  let text;
  if (!response.ok) {
    // Fallback templates if API fails — never block a notification from sending
    const FALLBACKS = {
      daily_reminder: `Don't forget to log ${kid.name}'s activities today!`,
      streak_at_risk: `${kid.name}'s streak is about to end — log an activity now!`,
      milestone_reached: `${kid.name} just hit a new milestone! 🎉`,
      inactivity_nudge: `We miss seeing ${kid.name}'s progress — come log an activity!`,
    };
    text = FALLBACKS[notificationType] || FALLBACKS.daily_reminder;
  } else {
    const data = await response.json();
    text = (data.content?.[0]?.text || '').trim().replace(/^["']|["']$/g, '');
    if (!text) text = `Time to log ${kid.name}'s activities!`;
  }

  const id = require('crypto').randomUUID();
  const expires = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  await db.run(
    `INSERT INTO smart_notification_cache (id, cache_key, notification_text, generated_at, cache_expires_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (cache_key) DO UPDATE SET notification_text=excluded.notification_text, generated_at=excluded.generated_at, cache_expires_at=excluded.cache_expires_at`,
    id, cacheKey, text, new Date().toISOString(), expires
  );

  return { text, from_cache: false };
}

module.exports = { generateSmartNotification };
