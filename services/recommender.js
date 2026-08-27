'use strict';
const db = require('../db');
const AGE_PRIORITY = {
  toddler: ['Motor', 'Language', 'Social', 'Sleep', 'Nutrition'],
  school:  ['Academic', 'Behaviour', 'Physical', 'Social', 'Health'],
  teen:    ['Social', 'Academic', 'Physical', 'Behaviour', 'Health'],
};
function getAgeBracket(dob) {
  const years = (Date.now() - new Date(dob)) / (1000 * 60 * 60 * 24 * 365.25);
  if (years <= 3) return 'toddler';
  if (years <= 12) return 'school';
  return 'teen';
}
async function getRecommendations(kidId) {
  const kid = await db.get('SELECT id, name, dob FROM kids WHERE id = ?', kidId);
  if (!kid) throw new Error('Kid not found');
  const ageBracket = getAgeBracket(kid.dob);
  const priorityCategories = AGE_PRIORITY[ageBracket];
  const cutoff = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  const logs = await db.all('SELECT LOWER(category) as category, COUNT(*) as log_count FROM activity_logs WHERE kid_id = ? AND date >= ? GROUP BY LOWER(category)', kidId, cutoff);
  const logsByCategory = {};
  logs.forEach(r => { logsByCategory[r.category] = parseInt(r.log_count); });
  const gapScores = priorityCategories.map((cat, i) => ({
    category: cat,
    count: logsByCategory[cat.toLowerCase()] || 0,
    score: (priorityCategories.length - i) / ((logsByCategory[cat.toLowerCase()] || 0) + 1),
  })).sort((a, b) => b.score - a.score);
  const recommendations = [];
  for (const gap of gapScores) {
    if (recommendations.length >= 3) break;
    const act = await db.get('SELECT id, name, category, points, icon FROM activities WHERE LOWER(category) = LOWER(?) ORDER BY RANDOM() LIMIT 1', gap.category);
    if (act) {
      const why = gap.count === 0 ? 'not logged this week' : `only ${gap.count}x this week`;
      recommendations.push({ id: act.id, name: act.name, category: act.category, points: act.points, icon_name: act.icon || 'star', reason: `${act.category} ${why}`, age_bracket: ageBracket });
    }
  }
  if (recommendations.length < 3) {
    const ids = recommendations.map(r => r.id);
    const ph = ids.length ? ids.map(() => '?').join(',') : "'__none__'";
    const fallback = await db.all(`SELECT id, name, category, points, icon FROM activities WHERE id NOT IN (${ph}) ORDER BY points DESC LIMIT ?`, [...ids, 3 - recommendations.length]);
    fallback.forEach(a => recommendations.push({ id: a.id, name: a.name, category: a.category, points: a.points, icon_name: a.icon || 'star', reason: 'Great activity for today!', age_bracket: ageBracket }));
  }
  return { kid_id: kidId, kid_name: kid.name, age_bracket: ageBracket, recommendations: recommendations.slice(0, 3), generated_at: new Date().toISOString() };
}
module.exports = { getRecommendations };
