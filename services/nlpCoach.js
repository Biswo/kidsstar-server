'use strict';
const db = require('../db');
async function getCoachingTips(kidId, forceRefresh = false) {
  const now = new Date().toISOString();
  if (!forceRefresh) {
    const cached = await db.get('SELECT coaching_text, generated_at FROM eval_coaching_text WHERE kid_id = ? AND cache_expires_at > ?', kidId, now);
    if (cached) return { kid_id: kidId, coaching_tips: JSON.parse(cached.coaching_text), generated_at: cached.generated_at, from_cache: true };
  }
  const kid = await db.get('SELECT id, name, dob FROM kids WHERE id = ?', kidId);
  if (!kid) throw new Error('Kid not found');
  const ageYears = Math.floor((Date.now() - new Date(kid.dob)) / (1000 * 60 * 60 * 24 * 365.25));
  const cds = await db.get('SELECT cds_score, grade, category_breakdown FROM cds_snapshots WHERE kid_id = ? ORDER BY date DESC LIMIT 1', kidId);
  const cdsScore = cds ? cds.cds_score : 0;
  const grade = cds ? cds.grade : 'At Risk';
  const raw = cds ? cds.category_breakdown : '{}';
  const breakdown = typeof raw === 'string' ? JSON.parse(raw) : (raw || {});
  const sorted = Object.entries(breakdown).sort((a, b) => b[1].percentage - a[1].percentage);
  const topCats = sorted.slice(0, 3).map(([c]) => c);
  const weakCats = sorted.slice(-3).map(([c]) => c);
  const cutoff = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  const logsRow = await db.get('SELECT COUNT(*) as total FROM activity_logs WHERE kid_id = ? AND date >= ?', kidId, cutoff);
  const recentLogs = parseInt(logsRow ? logsRow.total : 0) || 0;
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY not set');
  const body = {
    model: 'claude-sonnet-4-6',
    max_tokens: 400,
    system: 'You are a child development coach for ZobbyKids. Generate exactly 3 short personalised coaching tips for the parent. Each tip under 30 words. Return ONLY a JSON array of 3 strings.',
    messages: [{ role: 'user', content: 'Child: ' + kid.name + ', age ' + ageYears + '. Score: ' + cdsScore + '/100 (' + grade + '). Strong: ' + (topCats.join(', ') || 'none') + '. Needs work: ' + (weakCats.join(', ') || 'none') + '. Activities this week: ' + recentLogs }]
  };
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error('Anthropic API error ' + response.status);
  const data = await response.json();
  const rawText = (data.content && data.content[0] && data.content[0].text) || '[]';
  let tips;
  try {
    tips = JSON.parse(rawText.replace(/```json|```/g, '').trim());
    if (!Array.isArray(tips)) throw new Error();
    tips = tips.slice(0, 3);
  } catch(e) {
    tips = ['Keep encouraging ' + kid.name + ' with daily activities!', 'Consistency is key — even 10 minutes makes a difference.', 'Celebrate small wins to build lasting habits.'];
  }
  const expires = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const id = require('crypto').randomUUID();
  await db.run('INSERT INTO eval_coaching_text (id, kid_id, coaching_text, model_used, generated_at, cache_expires_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (kid_id) DO UPDATE SET coaching_text=excluded.coaching_text, generated_at=excluded.generated_at, cache_expires_at=excluded.cache_expires_at', id, kidId, JSON.stringify(tips), 'claude-sonnet-4-6', now, expires);
  return { kid_id: kidId, kid_name: kid.name, coaching_tips: tips, cds_score: cdsScore, generated_at: now, from_cache: false };
}
module.exports = { getCoachingTips };
