// ╔══════════════════════════════════════════════════════════╗
// ║  KidsStar Family Tracker — Express Server Entry Point    ║
// ║  © 2025 Biswo Thapa · All Rights Reserved                ║
// ╚══════════════════════════════════════════════════════════╝
'use strict';

require('dotenv').config();
const express      = require('express');
const cors         = require('cors');
const path         = require('path');
const rateLimit    = require('express-rate-limit');
const cron         = require('node-cron');
const { initDB }   = require('./db/setup');
const { fireActivityReminders } = require('./services/activityNotifications');

const app  = express();
const PORT = process.env.PORT || 3000;

// ── Middleware ────────────────────────────────────────────
app.use(cors({ origin: process.env.NODE_ENV === 'production' ? process.env.CORS_ORIGIN : '*' }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Trust Railway proxy
app.set('trust proxy', 1);

// Rate limiting (production only)
if (process.env.NODE_ENV === 'production') {
  app.use('/api', rateLimit({
    windowMs: 60 * 1000,
    max: 100,
    message: { error: 'Too many requests — please try again in a minute.' },
  }));
}

// Request logger (dev)
if (process.env.NODE_ENV !== 'production') {
  app.use((req, _res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
    next();
  });
}

// ── Routes ────────────────────────────────────────────────
app.use('/api/auth',         require('./routes/auth'));
app.use('/api/subscription', require('./routes/subscription'));
app.use('/api/kids',         require('./routes/kids'));
app.use('/api/kidactivities', require('./routes/kidActivities'));
app.use('/api/activities',    require('./routes/activities'));
app.use('/api/logs',         require('./routes/logs'));
app.use('/api/school',       require('./routes/school'));
app.use('/api/health',       require('./routes/health'));
app.use('/api/family',       require('./routes/family'));
app.use('/api/reports',      require('./routes/reports'));
app.use('/api/referrals',    require('./routes/referrals'));
app.use('/api/admin',        require('./routes/admin'));
app.use('/api/routine',      require('./routes/routine'));
app.use('/api/autism',       require('./routes/autism'));
app.use('/api',              require('./routes/special'));
app.use('/api/diary',        require('./routes/diary'));
app.use('/api/export',       require('./routes/export'));
app.use('/api/rewards',      require('./routes/rewards'));
app.use('/api/wallet',       require('./routes/wallet'));
app.use('/api/screentime',   require('./routes/screentime'));
app.use('/api/behaviour',     require('./routes/behaviour'));
app.use('/api/delay',         require('./routes/delay'));
app.use('/api/zobbychamp',   require('./routes/zobbychamp'));
app.use('/api/network',      require('./routes/network'));
app.use('/api',              require('./routes/ai'));
app.use('/api',              require('./routes/ai789'));
app.use('/api/sessions',     require('./routes/sessions'));

// ── Cron — activity reminders (every minute) ──────────────
cron.schedule('* * * * *', () => {
  fireActivityReminders().catch(err =>
    console.error('[Cron] Activity reminder error:', err.message)
  );
});

// ── PWA ───────────────────────────────────────────────────
app.get('/app', (req, res) => {
  res.sendFile(path.join(__dirname, '../client/pwa.html'));
});
app.use(express.static(path.join(__dirname, '../client')));
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

// ── Global error handler ──────────────────────────────────
app.use((err, _req, res, _next) => {
  console.error('[ERROR]', err.message);
  res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
});

// ── Boot ──────────────────────────────────────────────────
(async () => {
  initDB().catch(console.error);
  require('./db/migrations/add_user_profile_fields');
  require('./db/migrations/add_kids_columns');
  require('./db/migrations/add_special_needs_type');
  
// Privacy Policy
app.get('/privacy', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>ZobbyKids Privacy Policy</title>
  <style>
    * { margin:0; padding:0; box-sizing:border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background:#F0FDF4; color:#111827; }
    .header { background: linear-gradient(135deg, #065F46, #059669); padding: 40px 24px; text-align:center; }
    .header h1 { color:#FCD34D; font-size:28px; font-weight:900; margin-bottom:6px; }
    .header p { color:rgba(255,255,255,0.8); font-size:14px; }
    .container { max-width:760px; margin:0 auto; padding:32px 24px; }
    .card { background:#fff; border-radius:16px; padding:24px; margin-bottom:20px; box-shadow:0 2px 8px rgba(0,0,0,0.06); }
    h2 { color:#065F46; font-size:18px; font-weight:800; margin-bottom:12px; padding-bottom:8px; border-bottom:2px solid #D1FAE5; }
    p { color:#374151; font-size:15px; line-height:1.7; margin-bottom:10px; }
    ul { padding-left:20px; margin-bottom:10px; }
    li { color:#374151; font-size:15px; line-height:1.8; }
    .badge { display:inline-block; background:#D1FAE5; color:#065F46; font-size:12px; font-weight:700; padding:4px 12px; border-radius:20px; margin-bottom:16px; }
    .footer { text-align:center; padding:24px; color:#6B7280; font-size:13px; }
    .highlight { background:#FEF3C7; border-left:4px solid #F59E0B; padding:12px 16px; border-radius:0 8px 8px 0; margin:12px 0; }
  </style>
</head>
<body>
  <div class="header">
    <h1>ZobbyKids Privacy Policy</h1>
    <p>Effective Date: January 1, 2025 &nbsp;·&nbsp; Version 1.0</p>
  </div>
  <div class="container">
    <div class="card">
      <span class="badge">COPPA Compliant</span>
      <h2>1. Introduction</h2>
      <p>ZobbyKids ("we", "our", or "us") is a family activity tracking app designed for parents to monitor and encourage positive behaviours in their children. We are committed to protecting your family's privacy and complying with the Children's Online Privacy Protection Act (COPPA).</p>
      <p>This Privacy Policy explains how we collect, use, and protect information when you use the ZobbyKids app.</p>
    </div>
    <div class="card">
      <h2>2. Information We Collect</h2>
      <p><strong>Parent/Guardian Information:</strong></p>
      <ul>
        <li>Name, email address, phone number</li>
        <li>City, state, country, and postal code</li>
        <li>Account credentials (encrypted)</li>
      </ul>
      <p><strong>Child Information (requires parental consent):</strong></p>
      <ul>
        <li>Child's first name and date of birth</li>
        <li>Grade level and school name (optional)</li>
        <li>Activity logs recorded by parents</li>
        <li>Health notes added by parents (optional)</li>
        <li>Points and reward goals set by parents</li>
      </ul>
      <div class="highlight">
        <strong>Important:</strong> We never collect personal information directly from children. All child data is entered and controlled exclusively by parents or legal guardians.
      </div>
    </div>
    <div class="card">
      <h2>3. How We Use Your Information</h2>
      <ul>
        <li>To provide the ZobbyKids app functionality</li>
        <li>To display activity tracking and progress within your family account</li>
        <li>To send optional notifications you configure</li>
        <li>To generate reports visible only to your family</li>
        <li>To improve our services through anonymized usage analytics</li>
      </ul>
    </div>
    <div class="card">
      <h2>4. Our Privacy Promises</h2>
      <ul>
        <li>🔒 Your data is never sold to third parties</li>
        <li>🚫 No advertising or behavioural tracking on child data</li>
        <li>👨‍👩‍👧 Child data is only visible to parents in your family account</li>
        <li>🗑️ You can delete your child's data at any time in Settings</li>
        <li>🔐 All data is encrypted in transit and at rest</li>
      </ul>
    </div>
    <div class="card">
      <h2>5. COPPA Compliance</h2>
      <p>ZobbyKids complies with the Children's Online Privacy Protection Act (COPPA). We do not knowingly collect personal information from children under 13 without verifiable parental consent.</p>
      <p>When you add a child profile, we record your parental consent with a timestamp and policy version number. You may withdraw consent at any time by deleting your child's profile in the app.</p>
    </div>
    <div class="card">
      <h2>6. Data Security</h2>
      <p>We implement industry-standard security measures including:</p>
      <ul>
        <li>HTTPS encryption for all data transmission</li>
        <li>Encrypted password storage using bcrypt</li>
        <li>Secure PostgreSQL database hosted on Railway</li>
        <li>JWT-based authentication with token expiration</li>
      </ul>
    </div>
    <div class="card">
      <h2>7. Data Retention & Deletion</h2>
      <p>You may request deletion of your account and all associated data by contacting us at <a href="mailto:privacy@zobbykids.com">privacy@zobbykids.com</a>. We will process deletion requests within 30 days.</p>
    </div>
    <div class="card">
      <h2>8. Contact Us</h2>
      <p>If you have questions about this Privacy Policy or our data practices, please contact us:</p>
      <p><strong>Email:</strong> privacy@zobbykids.com<br>
      <strong>App:</strong> ZobbyKids<br>
      <strong>Version:</strong> 1.0</p>
    </div>
  </div>
  <div class="footer">
    <p>© 2025 ZobbyKids. All rights reserved.</p>
    <p style="margin-top:6px;">Policy Version 1.0 · Last updated January 2025</p>
  </div>
</body>
</html>`);
});

app.listen(PORT, () => {
    console.log(`\n🌟 KidsStar API running on http://localhost:${PORT}`);
    console.log(`   Environment : ${process.env.NODE_ENV || 'development'}`);
    console.log(`   Database    : ${process.env.DB_PATH || './kidsstar.db'}\n`);
  });
})();

module.exports = app;