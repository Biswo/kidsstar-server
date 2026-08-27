'use strict';
const db = require('../db');

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

async function scheduleActivityReminders(kidActivityId, userId) {
  try {
    const act = await db.get(
      'SELECT ka.*, k.first_name AS kid_name FROM kid_activities ka JOIN kids k ON k.id = ka.kid_id WHERE ka.id = ?',
      kidActivityId
    );
    if (!act) return;
    if (!act.reminder_enabled) { await cancelReminders(kidActivityId); return; }

    const tokenRow = await db.get('SELECT expo_push_token FROM push_tokens WHERE user_id = ? LIMIT 1', userId);
    if (!tokenRow) return;

    const days = Array.isArray(act.days_of_week) ? act.days_of_week : JSON.parse(act.days_of_week || '[]');
    const [sessionHour, sessionMin] = act.session_time.split(':').map(Number);
    const reminderMins = act.reminder_minutes || 30;
    let notifyHour = sessionHour;
    let notifyMin = sessionMin - reminderMins;
    if (notifyMin < 0) { notifyHour -= 1; notifyMin += 60; }
    const notifyTime = `${String(notifyHour).padStart(2,'0')}:${String(notifyMin).padStart(2,'0')}`;

    await cancelReminders(kidActivityId);
    for (const day of days) {
      await db.run(
        'INSERT INTO scheduled_notifications (kid_activity_id, user_id, day_of_week, notify_time, expo_push_token) VALUES (?, ?, ?, ?, ?)',
        kidActivityId, userId, day, notifyTime, tokenRow.expo_push_token
      );
    }
  } catch (err) {
    console.error('[ActivityNotif] schedule error:', err.message);
  }
}

async function cancelReminders(kidActivityId) {
  try {
    await db.run('DELETE FROM scheduled_notifications WHERE kid_activity_id = ?', kidActivityId);
  } catch (err) {
    console.error('[ActivityNotif] cancel error:', err.message);
  }
}

async function fireActivityReminders() {
  try {
    const now = new Date();
    const dayNames = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    const today = dayNames[now.getDay()];
    const currentTime = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;

    const due = await db.all(
      `SELECT sn.*, ka.activity_name, ka.venue, k.first_name AS kid_name
       FROM scheduled_notifications sn
       JOIN kid_activities ka ON ka.id = sn.kid_activity_id
       JOIN kids k ON k.id = ka.kid_id
       WHERE sn.day_of_week = ? AND sn.notify_time = ?
       AND (sn.last_sent_at IS NULL OR date(sn.last_sent_at) < date('now'))`,
      today, currentTime
    );

    if (!due || !due.length) return;

    const messages = due.map(row => ({
      to: row.expo_push_token,
      sound: 'default',
      title: `${row.activity_name} in 30 min`,
      body: row.venue
        ? `Time to head to ${row.venue}! ${row.kid_name}'s session starts soon.`
        : `${row.kid_name}'s ${row.activity_name} starts in 30 minutes!`,
      data: { type: 'activity_reminder', kidActivityId: row.kid_activity_id },
    }));

    await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(messages),
    });

    for (const row of due) {
      await db.run('UPDATE scheduled_notifications SET last_sent_at = datetime("now") WHERE id = ?', row.id);
    }
    console.log(`[ActivityNotif] Sent ${messages.length} reminders`);
  } catch (err) {
    console.error('[ActivityNotif] fire error:', err.message);
  }
}

async function savePushToken(userId, expoPushToken, platform) {
  try {
    await db.run(
      'INSERT INTO push_tokens (user_id, expo_push_token, device_platform) VALUES (?, ?, ?) ON CONFLICT (user_id, expo_push_token) DO UPDATE SET device_platform = ?',
      userId, expoPushToken, platform || null, platform || null
    );
  } catch (err) {
    console.error('[ActivityNotif] savePushToken error:', err.message);
  }
}


// ─── Schedule reminders for kid_activity_schedule sessions ────────────────────
async function scheduleSessionReminders(sessionId, userId) {
  try {
    const sess = await db.get(
      'SELECT kas.*, k.name AS kid_name FROM kid_activity_schedule kas JOIN kids k ON k.id = kas.kid_id WHERE kas.id = ?',
      sessionId
    );
    if (!sess) return;
    if (!sess.reminder_enabled) { await cancelSessionReminders(sessionId); return; }

    const tokenRow = await db.get('SELECT expo_push_token FROM push_tokens WHERE user_id = ? LIMIT 1', userId);
    if (!tokenRow) return;

    const days = typeof sess.days === 'string' ? JSON.parse(sess.days) : (sess.days || []);
    if (!sess.start_time) return;

    // Parse start time e.g. "4:30 PM" → 16:30
    const timePart = sess.start_time.replace(/ AM| PM/,'').trim();
    const isPM = sess.start_time.includes('PM');
    let [h, m] = timePart.split(':').map(Number);
    if (isPM && h !== 12) h += 12;
    if (!isPM && h === 12) h = 0;
    const reminderMins = sess.reminder_minutes || 30;
    let notifyH = h;
    let notifyM = m - reminderMins;
    if (notifyM < 0) { notifyH -= 1; notifyM += 60; }
    if (notifyH < 0) notifyH = 0;
    const notifyTime = `${String(notifyH).padStart(2,'0')}:${String(notifyM).padStart(2,'0')}`;

    await cancelSessionReminders(sessionId);
    for (const day of days) {
      await db.run(
        'INSERT INTO scheduled_notifications (session_id, user_id, day_of_week, notify_time, expo_push_token) VALUES (?, ?, ?, ?, ?)',
        sessionId, userId, day, notifyTime, tokenRow.expo_push_token
      );
    }
    console.log(`[SessionNotif] Scheduled ${days.length} reminders for session ${sessionId}`);
  } catch (err) {
    console.error('[SessionNotif] schedule error:', err.message);
  }
}

async function cancelSessionReminders(sessionId) {
  try {
    await db.run('DELETE FROM scheduled_notifications WHERE session_id = ?', sessionId);
  } catch (err) {
    console.error('[SessionNotif] cancel error:', err.message);
  }
}

module.exports = {scheduleActivityReminders, cancelReminders, fireActivityReminders, savePushToken, scheduleSessionReminders, cancelSessionReminders };