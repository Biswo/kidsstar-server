/**
 * Feature B — Backend: Delay Development Routes
 * File: ~/kidsstar-api/server/routes/delay.js
 *
 * Mount in server.js:
 *   const delayRoutes = require('./routes/delay');
 *   app.use('/api/delay', delayRoutes);
 */

const express = require('express');
const router  = express.Router();
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

function ageMultiplier(ageYears) {
  if (ageYears <= 2)  return 2.0; // toddler
  if (ageYears <= 7)  return 1.5; // elementary
  if (ageYears <= 10) return 1.0; // tween
  return 0.5;                      // teen
}

function calcMasteryIndex(successCount, totalCount) {
  if (!totalCount) return 0;
  return Math.round((successCount / totalCount) * 100 * 100) / 100;
}

function isRiskFlagged(masteryIndex, daysOverdue, threshold = 30) {
  return masteryIndex < 40 && daysOverdue > threshold;
}

// ─── GET /api/delay/:kidId/overview ──────────────────────────────────────────
// Returns: mastery index, flagged count, age group, last updated
router.get('/:kidId/overview', async (req, res) => {
  const { kidId } = req.params;
  try {
    const { rows: milestones } = await pool.query(
      `SELECT mastery_index, risk_flagged, last_updated, age_group
       FROM delay_milestones WHERE kid_id = $1`,
      [kidId]
    );

    if (!milestones.length) {
      return res.json({
        masteryIndex: 0,
        flaggedCount: 0,
        totalMilestones: 0,
        ageGroup: null,
        lastUpdated: null,
      });
    }

    const total = milestones.length;
    const avgMastery = milestones.reduce((s, m) => s + parseFloat(m.mastery_index || 0), 0) / total;
    const flaggedCount = milestones.filter(m => m.risk_flagged).length;
    const lastUpdated = milestones.reduce((latest, m) =>
      !latest || new Date(m.last_updated) > new Date(latest) ? m.last_updated : latest, null
    );
    const ageGroup = milestones[0]?.age_group || null;

    res.json({
      masteryIndex: Math.round(avgMastery * 100) / 100,
      flaggedCount,
      totalMilestones: total,
      ageGroup,
      lastUpdated,
    });
  } catch (err) {
    console.error('GET /delay/:kidId/overview', err);
    res.status(500).json({ error: err.message });
  }
});

// ─── GET /api/delay/:kidId/milestones ─────────────────────────────────────────
// Returns milestones grouped by domain
router.get('/:kidId/milestones', async (req, res) => {
  const { kidId } = req.params;
  try {
    const { rows } = await pool.query(
      `SELECT m.*,
              COUNT(o.id) FILTER (WHERE o.outcome = 'success')  AS success_count,
              COUNT(o.id) FILTER (WHERE o.outcome = 'struggle') AS struggle_count,
              COUNT(o.id) AS total_obs
       FROM delay_milestones m
       LEFT JOIN delay_observations o ON o.milestone_id = m.id
       WHERE m.kid_id = $1
       GROUP BY m.id
       ORDER BY m.domain, m.target_age_months`,
      [kidId]
    );

    // Group by domain
    const grouped = {};
    for (const row of rows) {
      if (!grouped[row.domain]) grouped[row.domain] = [];
      grouped[row.domain].push({
        ...row,
        successCount:  parseInt(row.success_count  || 0),
        struggleCount: parseInt(row.struggle_count || 0),
        totalObs:      parseInt(row.total_obs      || 0),
      });
    }

    res.json({ milestones: grouped });
  } catch (err) {
    console.error('GET /delay/:kidId/milestones', err);
    res.status(500).json({ error: err.message });
  }
});

// ─── POST /api/delay/:kidId/setup ─────────────────────────────────────────────
// Called when kid enables delay_tracker — copies milestone templates for their age group
router.post('/:kidId/setup', async (req, res) => {
  const { kidId } = req.params;
  const { familyId, ageYears } = req.body;

  let ageGroup;
  if (ageYears <= 4)       ageGroup = '2-4';
  else if (ageYears <= 7)  ageGroup = '5-7';
  else if (ageYears <= 10) ageGroup = '8-10';
  else                     ageGroup = '11+';

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Enable delay_tracker on kid
    await client.query(
      `UPDATE kids SET delay_tracker = true WHERE id = $1`,
      [kidId]
    );

    // Check if milestones already seeded
    const { rows: existing } = await client.query(
      `SELECT id FROM delay_milestones WHERE kid_id = $1 LIMIT 1`,
      [kidId]
    );

    if (!existing.length) {
      // Copy templates for age group
      const { rows: templates } = await client.query(
        `SELECT * FROM delay_milestone_templates WHERE age_group = $1 ORDER BY sort_order`,
        [ageGroup]
      );

      for (const t of templates) {
        await client.query(
          `INSERT INTO delay_milestones
             (kid_id, family_id, domain, age_group, milestone_name, target_age_months, status)
           VALUES ($1, $2, $3, $4, $5, $6, 'unobserved')`,
          [kidId, familyId, t.domain, t.age_group, t.milestone_name, t.target_age_months]
        );
      }

      // Create settings row
      await client.query(
        `INSERT INTO delay_settings (kid_id, age_group)
         VALUES ($1, $2) ON CONFLICT (kid_id) DO UPDATE SET age_group = $2`,
        [kidId, ageGroup]
      );

      console.log(`Seeded ${templates.length} milestones for kid ${kidId} (age group ${ageGroup})`);
    }

    await client.query('COMMIT');
    res.json({ success: true, ageGroup });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('POST /delay/:kidId/setup', err);
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// ─── POST /api/delay/:kidId/observe ───────────────────────────────────────────
// Log a single observation (success or struggle) for a milestone
router.post('/:kidId/observe', async (req, res) => {
  const { kidId } = req.params;
  const { milestoneId, outcome, notes } = req.body; // outcome: 'success' | 'struggle'

  if (!['success', 'struggle'].includes(outcome)) {
    return res.status(400).json({ error: 'outcome must be success or struggle' });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Insert observation
    await client.query(
      `INSERT INTO delay_observations (kid_id, milestone_id, outcome, notes)
       VALUES ($1, $2, $3, $4)`,
      [kidId, milestoneId, outcome, notes || null]
    );

    // Recalculate mastery index for this milestone
    const { rows } = await client.query(
      `SELECT
         COUNT(*) FILTER (WHERE outcome = 'success')  AS success_count,
         COUNT(*) AS total_count,
         MIN(logged_at) AS first_observed
       FROM delay_observations WHERE milestone_id = $1`,
      [milestoneId]
    );

    const { success_count, total_count, first_observed } = rows[0];
    const masteryIndex = calcMasteryIndex(parseInt(success_count), parseInt(total_count));

    // Calculate days overdue
    const { rows: mRows } = await client.query(
      `SELECT target_age_months FROM delay_milestones WHERE id = $1`,
      [milestoneId]
    );
    const targetMonths = mRows[0]?.target_age_months || 0;
    const now = new Date();
    const targetDate = new Date(now);
    targetDate.setMonth(targetDate.getMonth() - targetMonths);
    const daysOverdue = first_observed
      ? Math.max(0, Math.floor((now - new Date(first_observed)) / 86400000) - targetMonths * 30)
      : 0;

    const riskFlagged = isRiskFlagged(masteryIndex, daysOverdue);

    // Determine status
    let status = 'unobserved';
    if (parseInt(total_count) > 0) {
      status = masteryIndex >= 70 ? 'established' : 'emerging';
    }

    await client.query(
      `UPDATE delay_milestones
       SET mastery_index = $1,
           risk_flagged  = $2,
           days_overdue  = $3,
           status        = $4,
           first_observed = COALESCE(first_observed, $5),
           last_updated  = NOW()
       WHERE id = $6`,
      [masteryIndex, riskFlagged, daysOverdue, status, first_observed, milestoneId]
    );

    await client.query('COMMIT');
    res.json({ masteryIndex, riskFlagged, status, daysOverdue });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('POST /delay/:kidId/observe', err);
    res.status(500).json({ error: err.message });
  } finally {
    client.release();
  }
});

// ─── GET /api/delay/:kidId/progress ───────────────────────────────────────────
// Returns 30/60/90 day trend data
router.get('/:kidId/progress', async (req, res) => {
  const { kidId } = req.params;
  try {
    const { rows } = await pool.query(
      `SELECT
         DATE_TRUNC('day', logged_at) AS day,
         COUNT(*) FILTER (WHERE outcome = 'success')  AS successes,
         COUNT(*) FILTER (WHERE outcome = 'struggle') AS struggles,
         COUNT(*) AS total
       FROM delay_observations
       WHERE kid_id = $1 AND logged_at >= NOW() - INTERVAL '90 days'
       GROUP BY day
       ORDER BY day`,
      [kidId]
    );

    res.json({ trend: rows });
  } catch (err) {
    console.error('GET /delay/:kidId/progress', err);
    res.status(500).json({ error: err.message });
  }
});

// ─── GET /api/delay/:kidId/insights ───────────────────────────────────────────
// Auto-generated alerts: Breakthrough / Routine / Flagged Risk
router.get('/:kidId/insights', async (req, res) => {
  const { kidId } = req.params;
  try {
    const { rows: milestones } = await pool.query(
      `SELECT m.milestone_name, m.domain, m.mastery_index, m.risk_flagged,
              m.status, m.last_updated, m.days_overdue,
              COUNT(o.id) AS total_obs
       FROM delay_milestones m
       LEFT JOIN delay_observations o ON o.milestone_id = m.id
       WHERE m.kid_id = $1
       GROUP BY m.id
       ORDER BY m.last_updated DESC`,
      [kidId]
    );

    const alerts = [];

    for (const m of milestones) {
      if (m.risk_flagged) {
        alerts.push({
          type: 'flagged_risk',
          title: 'Developmental Risk Flagged',
          body: `${m.milestone_name} (${m.domain}) — Mastery ${m.mastery_index}%, ${m.days_overdue} days overdue.`,
          severity: 'high',
          milestoneId: m.id,
        });
      } else if (m.status === 'established' && parseInt(m.total_obs) >= 3) {
        alerts.push({
          type: 'breakthrough',
          title: 'Breakthrough Achieved!',
          body: `${m.milestone_name} is now established with ${m.mastery_index}% mastery.`,
          severity: 'positive',
          milestoneId: m.id,
        });
      }
    }

    // Routine alert: check for 5-day observation streak
    const { rows: recentObs } = await pool.query(
      `SELECT DISTINCT DATE_TRUNC('day', logged_at)::date AS obs_day
       FROM delay_observations
       WHERE kid_id = $1 AND logged_at >= NOW() - INTERVAL '7 days'
       ORDER BY obs_day DESC`,
      [kidId]
    );

    if (recentObs.length >= 5) {
      alerts.push({
        type: 'routine',
        title: 'Great Tracking Streak!',
        body: `You have logged observations for ${recentObs.length} of the last 7 days. Keep it up!`,
        severity: 'info',
      });
    }

    res.json({ alerts });
  } catch (err) {
    console.error('GET /delay/:kidId/insights', err);
    res.status(500).json({ error: err.message });
  }
});

// ─── GET /api/delay/:kidId/report ─────────────────────────────────────────────
// Returns structured data for PDF export
router.get('/:kidId/report', async (req, res) => {
  const { kidId } = req.params;
  try {
    const { rows: kid } = await pool.query(
      `SELECT name, date_of_birth FROM kids WHERE id = $1`,
      [kidId]
    );

    const { rows: milestones } = await pool.query(
      `SELECT m.domain, m.milestone_name, m.status, m.mastery_index,
              m.risk_flagged, m.days_overdue, m.target_age_months,
              m.first_observed, m.last_updated,
              COUNT(o.id) FILTER (WHERE o.outcome = 'success')  AS success_count,
              COUNT(o.id) FILTER (WHERE o.outcome = 'struggle') AS struggle_count,
              COUNT(o.id) AS total_obs
       FROM delay_milestones m
       LEFT JOIN delay_observations o ON o.milestone_id = m.id
       WHERE m.kid_id = $1
       GROUP BY m.id
       ORDER BY m.domain, m.target_age_months`,
      [kidId]
    );

    res.json({
      generatedAt: new Date().toISOString(),
      kid: kid[0] || {},
      milestones,
      summary: {
        total: milestones.length,
        established: milestones.filter(m => m.status === 'established').length,
        emerging:    milestones.filter(m => m.status === 'emerging').length,
        unobserved:  milestones.filter(m => m.status === 'unobserved').length,
        flagged:     milestones.filter(m => m.risk_flagged).length,
      },
    });
  } catch (err) {
    console.error('GET /delay/:kidId/report', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
