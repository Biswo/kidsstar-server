// server/services/starterActivities.js — AI-8 Starter Activity Suggestions
'use strict';
const db = require('../db');

function getAgeBracket(dob) {
  const years = (Date.now() - new Date(dob)) / (1000 * 60 * 60 * 24 * 365.25);
  if (years <= 3) return 'toddler';
  if (years <= 12) return 'school';
  return 'teen';
}

// Recommended starter category mix per age bracket (broad coverage, not gap-based like AI-1)
const STARTER_CATEGORIES = {
  toddler: ['motor', 'language', 'social', 'sleep', 'nutrition'],
  school:  ['academic', 'behaviour', 'physical', 'social', 'health'],
  teen:    ['social', 'academic', 'physical', 'behaviour', 'health'],
};

async function getStarterActivities(kidId, forceRefresh = false) {
  // Check cache — this is a one-time-per-kid suggestion unless explicitly refreshed
  if (!forceRefresh) {
    const cached = await db.get(
      'SELECT suggested_activities, generated_at FROM starter_activity_suggestions WHERE kid_id = ?',
      kidId
    );
    if (cached) {
      return {
        kid_id: kidId,
        suggested_activities: typeof cached.suggested_activities === 'string'
          ? JSON.parse(cached.suggested_activities)
          : cached.suggested_activities,
        generated_at: cached.generated_at,
        from_cache: true,
      };
    }
  }

  const kid = await db.get('SELECT id, name, dob, is_special_needs, special_needs_type FROM kids WHERE id = ?', kidId);
  if (!kid) throw new Error('Kid not found');

  const ageBracket = getAgeBracket(kid.dob);
  const categories = STARTER_CATEGORIES[ageBracket];

  // Pick one representative activity per category (broad starter set, 5 activities)
  const suggestions = [];
  for (const cat of categories) {
    const act = await db.get(
      `SELECT id, name, category, points, icon FROM activities
       WHERE LOWER(category) = LOWER(?) ORDER BY points DESC LIMIT 1`,
      cat
    );
    if (act) {
      suggestions.push({
        id: act.id,
        name: act.name,
        category: act.category,
        points: act.points,
        icon_name: act.icon || 'star',
        reason: `Great starting point for ${ageBracket === 'toddler' ? 'toddlers' : ageBracket === 'school' ? 'school-age kids' : 'teens'}`,
      });
    }
  }

  const id = require('crypto').randomUUID();
  const now = new Date().toISOString();
  await db.run(
    `INSERT INTO starter_activity_suggestions (id, kid_id, suggested_activities, generated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (kid_id) DO UPDATE SET suggested_activities=excluded.suggested_activities, generated_at=excluded.generated_at`,
    id, kidId, JSON.stringify(suggestions), now
  );

  return {
    kid_id: kidId,
    kid_name: kid.name,
    age_bracket: ageBracket,
    suggested_activities: suggestions,
    generated_at: now,
    from_cache: false,
  };
}

module.exports = { getStarterActivities };
