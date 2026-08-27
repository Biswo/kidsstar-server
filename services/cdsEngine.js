'use strict';
const db = require('../db');
function getAgeBracket(dob) {
  const years = (Date.now() - new Date(dob)) / (1000 * 60 * 60 * 24 * 365.25);
  if (years <= 3) return 'toddler';
  if (years <= 12) return 'school';
  return 'teen';
}
function getGrade(s) {
  return s >= 80 ? 'Excellent' : s >= 60 ? 'Good' : s >= 40 ? 'Fair' : 'At Risk';
}
async function computeCDS(kidId, options = {}) {
  const { days = 30, forceRefresh = false } = options;
  const today = new Date().toISOString().slice(0, 10);
  if (!forceRefresh) {
    const c = await db.get('SELECT cds_score, grade, category_breakdown, created_at FROM cds_snapshots WHERE kid_id = ? AND date = ?', kidId, today);
    if (c) return { ...c, category_breakdown: typeof c.category_breakdown === 'string' ? JSON.parse(c.category_breakdown) : c.category_breakdown, from_cache: true };
  }
  const kid = await db.get('SELECT id, name, dob FROM kids WHERE id = ?', kidId);
  if (!kid) throw new Error('Kid not found');
  const ageBracket = getAgeBracket(kid.dob);
  const weightRows = await db.all('SELECT category, weight FROM cds_weights WHERE age_bracket = ?', ageBracket);
  const weights = {};
  weightRows.forEach(r => { weights[r.category.toLowerCase()] = parseFloat(r.weight); });
  const cutoff = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const logRows = await db.all('SELECT LOWER(category) as category, SUM(points) as total_points FROM activity_logs WHERE kid_id = ? AND date >= ? GROUP BY LOWER(category)', kidId, cutoff);
  const pts = {};
  logRows.forEach(r => { pts[r.category] = parseFloat(r.total_points) || 0; });
  const max = 5 * 10 * days;
  let ws = 0, tw = 0;
  const breakdown = {};
  for (const [cat, w] of Object.entries(weights)) {
    const earned = pts[cat] || 0;
    const pct = Math.min(earned / max, 1) * 100;
    ws += pct * w; tw += w;
    breakdown[cat] = { points: Math.round(earned), weight: w, contribution: Math.round(pct * w * 10) / 10, percentage: Math.round(pct) };
  }
  const cdsScore = tw > 0 ? Math.round(ws / tw * 10) / 10 : 0;
  const grade = getGrade(cdsScore);
  const id = require('crypto').randomUUID();
  await db.run('INSERT INTO cds_snapshots (id, kid_id, date, cds_score, grade, category_breakdown) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (kid_id, date) DO UPDATE SET cds_score=excluded.cds_score, grade=excluded.grade, category_breakdown=excluded.category_breakdown', id, kidId, today, cdsScore, grade, JSON.stringify(breakdown));
  return { kid_id: kidId, kid_name: kid.name, age_bracket: ageBracket, cds_score: cdsScore, grade, category_breakdown: breakdown, period_days: days, computed_at: new Date().toISOString(), from_cache: false };
}
module.exports = { computeCDS, getGrade };
