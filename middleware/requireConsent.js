// ============================================================
// KidsStar — requireConsent Middleware
// server/middleware/requireConsent.js
// ============================================================
const { v4: uuidv4 } = require('uuid');

function calculateAge(dobString) {
  const dob = new Date(dobString);
  const today = new Date();
  let age = today.getFullYear() - dob.getFullYear();
  const m = today.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < dob.getDate())) age--;
  return age;
}

function requireConsent(db) {
  return async (req, res, next) => {
    const { parent_consent_given, consent_policy_version, dob } = req.body;

    if (parent_consent_given !== true) {
      return res.status(400).json({
        error: 'CONSENT_REQUIRED',
        message: 'Parental consent is required to create a child profile. Please review the Privacy Policy and confirm consent.'
      });
    }

    const currentVersion = db.prepare(
      `SELECT value FROM admin_settings WHERE key = 'current_policy_version'`
    ).get();
    const expectedVersion = currentVersion?.value || 'v1.0';

    if (!consent_policy_version || consent_policy_version !== expectedVersion) {
      return res.status(400).json({
        error: 'POLICY_VERSION_MISMATCH',
        message: `Consent must be for policy ${expectedVersion}. Please reload the app.`,
        current_policy_version: expectedVersion
      });
    }

    if (!dob) {
      return res.status(400).json({
        error: 'DOB_REQUIRED',
        message: 'Child date of birth is required.'
      });
    }

    const age = calculateAge(dob);
    req.childAge = age;
    req.coppaApplies = age < 13;

    const consentId = uuidv4();
    try {
      await db.run(`
        INSERT INTO consent_records
          (id, family_id, parent_id, kid_id, consent_type, policy_version,
           given_at, ip_address, user_agent)
        VALUES (?, ?, ?, NULL, ?, ?, datetime('now'), ?, ?)
      `, 
        consentId,
        req.user.family_id,
        req.user.id,
        req.coppaApplies ? 'coppa' : 'account',
        consent_policy_version,
        req.ip || null,
        req.headers['user-agent'] || null
      );
      req.consentId = consentId;
      next();
    } catch (err) {
      console.error('Consent record failed:', err);
      return res.status(500).json({
        error: 'CONSENT_RECORD_FAILED',
        message: 'Could not record consent. Please try again.'
      });
    }
  };
}

module.exports = { requireConsent, calculateAge };
