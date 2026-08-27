// ╔══════════════════════════════════════════════════════════╗
// ║  ZobbyKids — Email Service (Resend API)                  ║
// ║  Uses Resend.com HTTPS API — works on all cloud hosts    ║
// ║  © 2025 Biswo Thapa · All Rights Reserved                ║
// ╚══════════════════════════════════════════════════════════╝
'use strict';

const https = require('https');

async function sendEmail({ to, subject, html, text }) {
  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    console.warn('[EMAIL] RESEND_API_KEY not set — OTP logged to console only');
    return { success: false, dev: true };
  }

  const fromName = process.env.EMAIL_FROM_NAME || 'ZobbyKids Family Tracker';
  const fromEmail = process.env.EMAIL_USER || 'noreply@zobbykids.com';

  const body = JSON.stringify({
    from: `${fromName} <${fromEmail}>`,
    to: [to],
    subject,
    html,
    text,
  });

  return new Promise((resolve) => {
    const req = https.request({
      hostname: 'api.resend.com',
      path: '/emails',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          console.log(`[EMAIL] Sent to ${to} via Resend`);
          resolve({ success: true });
        } else {
          console.error(`[EMAIL] Resend error ${res.statusCode}: ${data}`);
          resolve({ success: false, error: data });
        }
      });
    });
    req.on('error', (e) => {
      console.error(`[EMAIL] Request failed: ${e.message}`);
      resolve({ success: false, error: e.message });
    });
    req.write(body);
    req.end();
  });
}

// ─── Shared email wrapper ─────────────────────────────────────────────────────
function emailWrapper(headerContent, bodyContent, footerNote = '') {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <link href="https://fonts.googleapis.com/css2?family=Baloo+2:wght@400;600;700;800&family=Nunito:wght@400;600;700&display=swap" rel="stylesheet">
  <title>ZobbyKids</title>
</head>
<body style="margin:0;padding:0;background:#F1F5F9;font-family:'Nunito',Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#F1F5F9;padding:40px 20px;">
    <tr><td align="center">

      <!-- Card -->
      <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:24px;overflow:hidden;box-shadow:0 8px 40px rgba(249,115,22,0.14);">

        <!-- Header -->
        <tr><td style="background:linear-gradient(135deg,#F97316 0%,#84CC16 50%,#22C55E 100%);padding:40px 40px 36px;text-align:center;">
          <!-- Z Logo -->
          <table cellpadding="0" cellspacing="0" style="margin:0 auto 16px;">
            <tr><td style="background:#ffffff;border-radius:16px;width:64px;height:64px;text-align:center;vertical-align:middle;box-shadow:0 4px 16px rgba(0,0,0,0.12);">
              <span style="font-family:'Baloo 2',Arial,sans-serif;font-size:36px;font-weight:800;color:#F97316;line-height:64px;display:block;">Z</span>
            </td></tr>
          </table>
          <!-- Brand name -->
          <div style="font-family:'Baloo 2',Arial,sans-serif;font-size:26px;font-weight:800;color:#ffffff;margin:0 0 4px;letter-spacing:-0.5px;">ZobbyKids</div>
          <div style="font-family:'Nunito',Arial,sans-serif;font-size:13px;color:rgba(255,255,255,0.85);letter-spacing:1px;text-transform:uppercase;">Family Tracker</div>
          ${headerContent}
        </td></tr>

        <!-- Body -->
        <tr><td style="padding:40px;">
          ${bodyContent}
        </td></tr>

        <!-- Footer -->
        <tr><td style="background:#F8FAFC;border-top:1px solid #E2E8F0;padding:24px 40px;text-align:center;">
          <p style="font-family:'Nunito',Arial,sans-serif;font-size:12px;color:#9CA3AF;margin:0 0 4px;">
            ${footerNote || 'Questions? Reply to this email — we\'re happy to help.'}
          </p>
          <p style="font-family:'Nunito',Arial,sans-serif;font-size:12px;color:#B0B8C1;margin:0;">
            © 2025 ZobbyKids Family Tracker · <a href="https://zobbykids.com/privacy" style="color:#F97316;text-decoration:none;">Privacy Policy</a> · <a href="https://zobbykids.com/terms" style="color:#F97316;text-decoration:none;">Terms</a>
          </p>
        </td></tr>

      </table>
      <!-- End card -->

    </td></tr>
  </table>
</body>
</html>`;
}

// ─── OTP Verification Email ───────────────────────────────────────────────────
async function sendOTPEmail({ to, name, otp, expiresMinutes = 15 }) {
  const headerContent = `
    <p style="font-family:'Nunito',Arial,sans-serif;font-size:14px;color:rgba(255,255,255,0.9);margin:16px 0 0;">Verify your account</p>
  `;

  const bodyContent = `
    <p style="font-family:'Nunito',Arial,sans-serif;font-size:17px;color:#1F2937;margin:0 0 8px;font-weight:700;">Hi ${name}! 👋</p>
    <p style="font-family:'Nunito',Arial,sans-serif;font-size:15px;color:#6B7280;margin:0 0 32px;line-height:1.7;">
      Welcome to ZobbyKids! Use the code below to verify your account and start tracking your family's journey.
    </p>

    <!-- OTP Box -->
    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:32px;">
      <tr><td style="background:linear-gradient(135deg,#FFF7ED,#F0FDF4);border:2px solid #F97316;border-radius:20px;padding:32px;text-align:center;">
        <p style="font-family:'Nunito',Arial,sans-serif;font-size:11px;color:#F97316;font-weight:700;letter-spacing:3px;text-transform:uppercase;margin:0 0 16px;">Your Verification Code</p>
        <div style="font-family:'Baloo 2',Arial,sans-serif;font-size:56px;font-weight:800;color:#F97316;letter-spacing:14px;line-height:1;">${otp}</div>
        <table cellpadding="0" cellspacing="0" style="margin:16px auto 0;">
          <tr><td style="background:#FFF3CD;border-radius:20px;padding:6px 16px;">
            <p style="font-family:'Nunito',Arial,sans-serif;font-size:12px;color:#92710A;margin:0;font-weight:600;">⏰ Expires in ${expiresMinutes} minutes</p>
          </td></tr>
        </table>
      </td></tr>
    </table>

    <!-- Steps -->
    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:28px;">
      <tr>
        <td style="background:#F8FAFC;border-radius:12px;padding:16px 20px;">
          <p style="font-family:'Baloo 2',Arial,sans-serif;font-size:13px;font-weight:700;color:#374151;margin:0 0 10px;">How to verify:</p>
          <p style="font-family:'Nunito',Arial,sans-serif;font-size:13px;color:#6B7280;margin:0 0 6px;">① Open the ZobbyKids app</p>
          <p style="font-family:'Nunito',Arial,sans-serif;font-size:13px;color:#6B7280;margin:0 0 6px;">② Go to the verification screen</p>
          <p style="font-family:'Nunito',Arial,sans-serif;font-size:13px;color:#6B7280;margin:0;">③ Enter the 6-digit code above</p>
        </td>
      </tr>
    </table>

    <p style="font-family:'Nunito',Arial,sans-serif;font-size:13px;color:#9CA3AF;margin:0;line-height:1.6;">
      Didn't create a ZobbyKids account? You can safely ignore this email.
    </p>
  `;

  const html = emailWrapper(
    headerContent,
    bodyContent,
    "Didn't request this? Ignore this email — your account is safe."
  );

  const result = await sendEmail({
    to,
    subject: `${otp} — Your ZobbyKids Verification Code`,
    html,
    text: `Hi ${name},\n\nYour ZobbyKids verification code is: ${otp}\n\nExpires in ${expiresMinutes} minutes.\n\n© 2025 ZobbyKids Family Tracker`,
  });

  if (!result.success) {
    console.log(`[EMAIL-FALLBACK] OTP for ${to}: ${otp}`);
  }

  return result;
}

// ─── Welcome Email ────────────────────────────────────────────────────────────
async function sendWelcomeEmail({ to, name, familyCode }) {
  const headerContent = `
    <p style="font-family:'Nunito',Arial,sans-serif;font-size:14px;color:rgba(255,255,255,0.9);margin:16px 0 0;">🎉 Your family is all set!</p>
  `;

  const bodyContent = `
    <p style="font-family:'Nunito',Arial,sans-serif;font-size:17px;color:#1F2937;margin:0 0 8px;font-weight:700;">Welcome to ZobbyKids, ${name}! 🌟</p>
    <p style="font-family:'Nunito',Arial,sans-serif;font-size:15px;color:#6B7280;margin:0 0 28px;line-height:1.7;">
      Your account is verified and ready. Start tracking your children's activities, milestones, and achievements today.
    </p>

    <!-- Family Code Box -->
    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:28px;">
      <tr><td style="background:linear-gradient(135deg,#FFF7ED,#F0FDF4);border:2px solid #F97316;border-radius:20px;padding:28px;text-align:center;">
        <p style="font-family:'Nunito',Arial,sans-serif;font-size:11px;color:#F97316;font-weight:700;letter-spacing:3px;text-transform:uppercase;margin:0 0 12px;">Your Family Invite Code</p>
        <div style="font-family:'Baloo 2',Arial,sans-serif;font-size:44px;font-weight:800;color:#F97316;letter-spacing:10px;line-height:1;">${familyCode}</div>
        <p style="font-family:'Nunito',Arial,sans-serif;font-size:13px;color:#6B7280;margin:12px 0 0;">Share this code with your partner to join your family</p>
      </td></tr>
    </table>

    <!-- Feature highlights -->
    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:28px;">
      <tr>
        <td style="background:#F8FAFC;border-radius:12px;padding:20px;">
          <p style="font-family:'Baloo 2',Arial,sans-serif;font-size:14px;font-weight:700;color:#374151;margin:0 0 14px;">What you can do now:</p>
          <table cellpadding="0" cellspacing="0" width="100%">
            <tr><td style="padding:5px 0;">
              <span style="display:inline-block;width:28px;height:28px;background:#F97316;border-radius:8px;text-align:center;line-height:28px;font-size:14px;margin-right:10px;vertical-align:middle;">✓</span>
              <span style="font-family:'Nunito',Arial,sans-serif;font-size:13px;color:#4B5563;vertical-align:middle;">Add your children's profiles</span>
            </td></tr>
            <tr><td style="padding:5px 0;">
              <span style="display:inline-block;width:28px;height:28px;background:#F97316;border-radius:8px;text-align:center;line-height:28px;font-size:14px;margin-right:10px;vertical-align:middle;">✓</span>
              <span style="font-family:'Nunito',Arial,sans-serif;font-size:13px;color:#4B5563;vertical-align:middle;">Log daily activities and earn points</span>
            </td></tr>
            <tr><td style="padding:5px 0;">
              <span style="display:inline-block;width:28px;height:28px;background:#F97316;border-radius:8px;text-align:center;line-height:28px;font-size:14px;margin-right:10px;vertical-align:middle;">✓</span>
              <span style="font-family:'Nunito',Arial,sans-serif;font-size:13px;color:#4B5563;vertical-align:middle;">Invite your partner with the code above</span>
            </td></tr>
            <tr><td style="padding:5px 0;">
              <span style="display:inline-block;width:28px;height:28px;background:#F97316;border-radius:8px;text-align:center;line-height:28px;font-size:14px;margin-right:10px;vertical-align:middle;">✓</span>
              <span style="font-family:'Nunito',Arial,sans-serif;font-size:13px;color:#4B5563;vertical-align:middle;">Track milestones, health and school points</span>
            </td></tr>
          </table>
        </td>
      </tr>
    </table>

    <!-- Trial reminder -->
    <table width="100%" cellpadding="0" cellspacing="0">
      <tr><td style="background:#FFF8F0;border-left:4px solid #F59E0B;border-radius:0 12px 12px 0;padding:16px 20px;">
        <p style="font-family:'Nunito',Arial,sans-serif;font-size:13px;color:#92400E;margin:0;font-weight:600;">
          🎁 You're on a 14-day free trial — no credit card required. Enjoy full access!
        </p>
      </td></tr>
    </table>
  `;

  const html = emailWrapper(headerContent, bodyContent);

  await sendEmail({
    to,
    subject: `🌟 Welcome to ZobbyKids, ${name}! Your family code is inside`,
    html,
    text: `Welcome to ZobbyKids, ${name}!\n\nYour family invite code is: ${familyCode}\n\nShare it with your partner to join your family.\n\n© 2025 ZobbyKids Family Tracker`,
  });
}


// ─── Partner Invite Email ──────────────────────────────────────────────────
async function sendPartnerInviteEmail({ to, inviterName, familyName, inviteCode }) {
  const headerContent = `
    <p style="font-family:'Nunito',Arial,sans-serif;font-size:14px;color:rgba(255,255,255,0.9);margin:16px 0 0;">You've been invited to join a family!</p>
  `;

  const bodyContent = `
    <p style="font-family:'Nunito',Arial,sans-serif;font-size:17px;color:#1F2937;margin:0 0 8px;font-weight:700;">Hi there! 👋</p>
    <p style="font-family:'Nunito',Arial,sans-serif;font-size:15px;color:#6B7280;margin:0 0 28px;line-height:1.7;">
      <strong>${inviterName}</strong> has invited you to join <strong>${familyName}</strong> on ZobbyKids — a family activity tracker that helps you track your children's growth, activities, and milestones together.
    </p>

    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:28px;">
      <tr><td style="background:linear-gradient(135deg,#FFF7ED,#F0FDF4);border:2px solid #F97316;border-radius:20px;padding:28px;text-align:center;">
        <p style="font-family:'Nunito',Arial,sans-serif;font-size:11px;color:#F97316;font-weight:700;letter-spacing:3px;text-transform:uppercase;margin:0 0 12px;">Your Invite Code</p>
        <div style="font-family:'Baloo 2',Arial,sans-serif;font-size:44px;font-weight:800;color:#F97316;letter-spacing:10px;line-height:1;">${inviteCode}</div>
        <p style="font-family:'Nunito',Arial,sans-serif;font-size:13px;color:#6B7280;margin:12px 0 0;">Enter this code in the app to join</p>
      </td></tr>
    </table>

    <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:28px;">
      <tr>
        <td style="background:#F8FAFC;border-radius:12px;padding:20px;">
          <p style="font-family:'Baloo 2',Arial,sans-serif;font-size:14px;font-weight:700;color:#374151;margin:0 0 14px;">How to join:</p>
          <table cellpadding="0" cellspacing="0" width="100%">
            <tr><td style="padding:5px 0;">
              <span style="display:inline-block;width:28px;height:28px;background:#F97316;border-radius:8px;text-align:center;line-height:28px;font-size:14px;margin-right:10px;vertical-align:middle;color:#fff;">1</span>
              <span style="font-family:'Nunito',Arial,sans-serif;font-size:13px;color:#4B5563;vertical-align:middle;">Download the ZobbyKids app</span>
            </td></tr>
            <tr><td style="padding:5px 0;">
              <span style="display:inline-block;width:28px;height:28px;background:#F97316;border-radius:8px;text-align:center;line-height:28px;font-size:14px;margin-right:10px;vertical-align:middle;color:#fff;">2</span>
              <span style="font-family:'Nunito',Arial,sans-serif;font-size:13px;color:#4B5563;vertical-align:middle;">Tap "Join Family" on the login screen</span>
            </td></tr>
            <tr><td style="padding:5px 0;">
              <span style="display:inline-block;width:28px;height:28px;background:#F97316;border-radius:8px;text-align:center;line-height:28px;font-size:14px;margin-right:10px;vertical-align:middle;color:#fff;">3</span>
              <span style="font-family:'Nunito',Arial,sans-serif;font-size:13px;color:#4B5563;vertical-align:middle;">Enter your name, the code above, and set a password</span>
            </td></tr>
            <tr><td style="padding:5px 0;">
              <span style="display:inline-block;width:28px;height:28px;background:#22C55E;border-radius:8px;text-align:center;line-height:28px;font-size:14px;margin-right:10px;vertical-align:middle;color:#fff;">✓</span>
              <span style="font-family:'Nunito',Arial,sans-serif;font-size:13px;color:#4B5563;vertical-align:middle;">You're in — same kids, same dashboard, full access</span>
            </td></tr>
          </table>
        </td>
      </tr>
    </table>

    <table width="100%" cellpadding="0" cellspacing="0">
      <tr><td style="background:#FFF7ED;border-left:4px solid #F97316;border-radius:0 12px 12px 0;padding:16px 20px;">
        <p style="font-family:'Nunito',Arial,sans-serif;font-size:13px;color:#9A3412;margin:0;font-weight:600;">
          This code is unique to your family and only works once. If you weren't expecting this invite, you can safely ignore this email.
        </p>
      </td></tr>
    </table>
  `;

  const html = emailWrapper(headerContent, bodyContent);

  await sendEmail({
    to,
    subject: `${inviterName} invited you to join ${familyName} on ZobbyKids`,
    html,
    text: `${inviterName} has invited you to join ${familyName} on ZobbyKids.\n\nYour invite code: ${inviteCode}\n\nDownload the app, tap "Join Family", enter your name and this code, then set a password.\n\n© 2025 ZobbyKids Family Tracker`,
  });
}

module.exports = { sendOTPEmail, sendWelcomeEmail, sendPartnerInviteEmail, sendEmail };
