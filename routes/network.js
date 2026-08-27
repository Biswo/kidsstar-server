// server/routes/network.js — Parent Network/Community
'use strict';
const express = require('express');
const router = express.Router();
const { v4: uuid } = require('uuid');
const { Pool } = require('pg');
const { requireAuth: auth } = require('../middleware/auth');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

function genCode() {
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

// GET /network/mine
router.get('/mine', auth, async (req, res) => {
  try {
    const memberRes = await pool.query(
      `SELECT nm.*, pn.name as network_name, pn.invite_code, pn.id as network_id, pn.description
       FROM network_members nm JOIN parent_networks pn ON pn.id=nm.network_id
       WHERE nm.user_id=$1 LIMIT 1`,
      [req.user.id]
    );
    if (!memberRes.rows.length) return res.json({ network: null });
    const member = memberRes.rows[0];

    const membersRes = await pool.query(
      `SELECT nm.*, u.name as user_name, u.profile_photo_url, u.relationship
       FROM network_members nm
       LEFT JOIN users u ON u.id=nm.user_id
       WHERE nm.network_id=$1 ORDER BY nm.joined_at ASC`,
      [member.network_id]
    );

    res.json({
      network: {
        id: member.network_id,
        name: member.network_name,
        invite_code: member.invite_code,
        description: member.description,
        members: membersRes.rows
      }
    });
  } catch(e) { console.error('[network/mine]', e.message); res.status(500).json({ error: e.message }); }
});

// POST /network/create
router.post('/create', auth, async (req, res) => {
  try {
    // Check if already in a network
    const existing = await pool.query('SELECT id FROM network_members WHERE user_id=$1 LIMIT 1', [req.user.id]);
    if (existing.rows.length) return res.status(409).json({ error: 'You are already in a community. Leave first to create a new one.' });

    const { name, description } = req.body;
    if (!name) return res.status(400).json({ error: 'Name required' });
    const id = uuid();
    const code = genCode();
    const now = new Date().toISOString();

    await pool.query(
      'INSERT INTO parent_networks (id,name,description,created_by,invite_code,family_id,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [id, name, description||null, req.user.id, code, req.user.family_id, now]
    );
    await pool.query(
      'INSERT INTO network_members (id,network_id,user_id,family_id,name,role,joined_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [uuid(), id, req.user.id, req.user.family_id, req.user.name, 'admin', now]
    );
    res.json({ success: true, id, invite_code: code });
  } catch(e) { console.error('[network/create]', e.message); res.status(500).json({ error: e.message }); }
});

// POST /network/join
router.post('/join', auth, async (req, res) => {
  try {
    const existing = await pool.query('SELECT id FROM network_members WHERE user_id=$1 LIMIT 1', [req.user.id]);
    if (existing.rows.length) return res.status(409).json({ error: 'You are already in a community. Leave first.' });

    const { invite_code } = req.body;
    const netRes = await pool.query('SELECT * FROM parent_networks WHERE invite_code=$1 LIMIT 1', [invite_code?.toUpperCase()]);
    if (!netRes.rows.length) return res.status(404).json({ error: 'Invalid invite code' });
    const network = netRes.rows[0];

    await pool.query(
      'INSERT INTO network_members (id,network_id,user_id,family_id,name,role,joined_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [uuid(), network.id, req.user.id, req.user.family_id, req.user.name, 'member', new Date().toISOString()]
    );
    res.json({ success: true, network_id: network.id });
  } catch(e) { console.error('[network/join]', e.message); res.status(500).json({ error: e.message }); }
});


// POST /network/invite — smart invite with email verification token
router.post('/invite', auth, async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email required' });

    const memberRes = await pool.query(
      'SELECT nm.*, pn.name as network_name, pn.invite_code FROM network_members nm JOIN parent_networks pn ON pn.id=nm.network_id WHERE nm.user_id=$1 LIMIT 1',
      [req.user.id]
    );
    if (!memberRes.rows.length) return res.status(404).json({ error: 'You are not in a community' });
    const member = memberRes.rows[0];

    // Check if already a member
    const alreadyMember = await pool.query(
      'SELECT nm.user_id FROM network_members nm JOIN users u ON u.id=nm.user_id WHERE nm.network_id=$1 AND u.email=$2',
      [member.network_id, email.toLowerCase()]
    );
    if (alreadyMember.rows.length) return res.status(409).json({ error: 'This person is already in your community' });

    // Create invite token
    const tokenRes = await pool.query(
      'INSERT INTO network_invites (network_id, inviter_id, invitee_email) VALUES ($1,$2,$3) RETURNING invite_token',
      [member.network_id, req.user.id, email.toLowerCase()]
    );
    const inviteToken = tokenRes.rows[0].invite_token;
    const verifyLink = `https://kidsstar-family-tracker-production.up.railway.app/api/network/accept-invite?token=${inviteToken}`;
    const inviterName = req.user.display_name || req.user.name || 'A parent';

    // Check if registered ZobbyKids user
    const userRes = await pool.query('SELECT id, name, email FROM users WHERE email=$1 LIMIT 1', [email.toLowerCase()]);
    const { sendEmail } = require('../services/email');

    if (userRes.rows.length) {
      // Registered — send verification link to join community
      await sendEmail({
        to: email,
        subject: inviterName + ' invited you to ' + member.network_name + ' on ZobbyKids',
        html: `<div style="font-family:Arial,sans-serif;max-width:500px;margin:0 auto;padding:20px;background:#fff">
          <div style="background:linear-gradient(135deg,#F97316,#84CC16,#22C55E);padding:24px;border-radius:16px;text-align:center;margin-bottom:24px">
            <h1 style="color:#fff;margin:0;font-size:24px">You're invited!</h1>
            <p style="color:rgba(255,255,255,0.9);margin:8px 0 0">${inviterName} wants you to join their community</p>
          </div>
          <h2 style="color:#1E3A5F">${member.network_name}</h2>
          <p style="color:#64748B">Hi ${userRes.rows[0].name}, you already have a ZobbyKids account. Click the button below to instantly join <strong>${member.network_name}</strong>.</p>
          <div style="text-align:center;margin:24px 0">
            <a href="${verifyLink}" style="background:#F97316;color:#fff;padding:14px 32px;border-radius:12px;text-decoration:none;font-weight:700;font-size:16px;display:inline-block">
              Join Community
            </a>
          </div>
          <p style="color:#94A3B8;font-size:12px;text-align:center">This link expires in 7 days. If you didn't expect this invite, ignore this email.</p>
        </div>`,
        text: inviterName + ' invited you to join ' + member.network_name + '. Open ZobbyKids and go to More > My Community > Join with code: ' + member.invite_code,
      });
      res.json({ success: true, type: 'registered', message: 'Verification email sent to registered user' });
    } else {
      // Not registered — send app download link
      await sendEmail({
        to: email,
        subject: inviterName + ' invited you to join ZobbyKids',
        html: `<div style="font-family:Arial,sans-serif;max-width:500px;margin:0 auto;padding:20px;background:#fff">
          <div style="background:linear-gradient(135deg,#F97316,#84CC16,#22C55E);padding:24px;border-radius:16px;text-align:center;margin-bottom:24px">
            <h1 style="color:#fff;margin:0;font-size:24px">Join ${member.network_name}!</h1>
            <p style="color:rgba(255,255,255,0.9);margin:8px 0 0">${inviterName} wants you to join their parent community</p>
          </div>
          <p style="color:#64748B">Download ZobbyKids and use this code to join the community:</p>
          <div style="background:#FFF7ED;border:2px solid #F97316;border-radius:16px;padding:24px;text-align:center;margin:20px 0">
            <p style="color:#94A3B8;font-size:11px;font-weight:700;letter-spacing:3px;margin:0 0 8px">COMMUNITY CODE</p>
            <div style="font-size:40px;font-weight:900;color:#F97316;letter-spacing:10px">${member.invite_code}</div>
          </div>
          <p style="color:#64748B"><strong>Step 1:</strong> Download ZobbyKids</p>
          <p style="color:#64748B"><strong>Step 2:</strong> Create your account</p>
          <p style="color:#64748B"><strong>Step 3:</strong> More → My Community → Join with the code above</p>
        </div>`,
        text: 'Download ZobbyKids and join ' + member.network_name + ' with code: ' + member.invite_code,
      });
      res.json({ success: true, type: 'unregistered', message: 'App download link sent' });
    }
  } catch(e) { console.error('[network/invite]', e.message); res.status(500).json({ error: e.message }); }
});

// GET /network/accept-invite — one-click join via email verification link
router.get('/accept-invite', async (req, res) => {
  try {
    const { token } = req.query;
    if (!token) return res.status(400).send('<h2>Invalid link</h2>');

    const inviteRes = await pool.query(
      'SELECT ni.*, pn.name as network_name, pn.invite_code FROM network_invites ni JOIN parent_networks pn ON pn.id=ni.network_id WHERE ni.invite_token=$1 AND ni.status=$2 AND ni.expires_at > NOW()',
      [token, 'pending']
    );
    if (!inviteRes.rows.length) return res.status(400).send('<h2 style="font-family:Arial;color:#EF4444">This invite link has expired or already been used.</h2>');

    const invite = inviteRes.rows[0];
    const userRes = await pool.query('SELECT * FROM users WHERE email=$1 LIMIT 1', [invite.invitee_email]);
    if (!userRes.rows.length) {
      return res.send(`<h2 style="font-family:Arial;color:#F97316">Please download ZobbyKids first!</h2>
        <p style="font-family:Arial">Create your account, then go to More → My Community → Join with code: <strong>${invite.invite_code}</strong></p>`);
    }

    const user = userRes.rows[0];
    // Check not already a member
    const exists = await pool.query('SELECT id FROM network_members WHERE network_id=$1 AND user_id=$2', [invite.network_id, user.id]);
    if (!exists.rows.length) {
      await pool.query(
        'INSERT INTO network_members (id,network_id,user_id,family_id,name,role,joined_at) VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,NOW())',
        [invite.network_id, user.id, user.family_id, user.name, 'member']
      );
    }
    await pool.query('UPDATE network_invites SET status=$1, used_at=NOW() WHERE invite_token=$2', ['used', token]);

    res.send(`<html><head><meta http-equiv="refresh" content="3;url=zobbykids://community"></head>
      <body style="font-family:Arial;text-align:center;padding:40px;background:#F1F5F9">
        <div style="background:linear-gradient(135deg,#F97316,#22C55E);padding:24px;border-radius:16px;color:#fff;max-width:400px;margin:0 auto">
          <h1>Welcome to ${invite.network_name}!</h1>
          <p>You've joined successfully. Opening ZobbyKids app...</p>
        </div>
      </body></html>`);
  } catch(e) { console.error('[accept-invite]', e.message); res.status(500).send('<h2>Error processing invite</h2>'); }
});

// POST /network/leave
router.post('/leave', auth, async (req, res) => {
  try {
    const memberRes = await pool.query('SELECT * FROM network_members WHERE user_id=$1 LIMIT 1', [req.user.id]);
    if (!memberRes.rows.length) return res.status(404).json({ error: 'Not in a network' });
    const member = memberRes.rows[0];

    const netRes = await pool.query('SELECT * FROM parent_networks WHERE id=$1', [member.network_id]);
    if (netRes.rows[0]?.created_by === req.user.id) {
      await pool.query('DELETE FROM network_members WHERE network_id=$1', [member.network_id]);
      await pool.query('DELETE FROM parent_networks WHERE id=$1', [member.network_id]);
    } else {
      await pool.query('DELETE FROM network_members WHERE id=$1', [member.id]);
    }
    res.json({ success: true });
  } catch(e) { console.error('[network/leave]', e.message); res.status(500).json({ error: e.message }); }
});

// DELETE /network/members/:id
router.delete('/members/:id', auth, async (req, res) => {
  try {
    const meRes = await pool.query('SELECT * FROM network_members WHERE user_id=$1 LIMIT 1', [req.user.id]);
    if (!meRes.rows.length || meRes.rows[0].role !== 'admin') return res.status(403).json({ error: 'Admin only' });
    await pool.query('DELETE FROM network_members WHERE id=$1', [req.params.id]);
    res.json({ success: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// POST /network/checkin
router.post('/checkin', auth, async (req, res) => {
  try {
    const { network_id, place, leaving_at, activity_name, session_id } = req.body;
    const now = new Date().toISOString();
    await pool.query(
      'DELETE FROM network_checkins WHERE network_id=$1 AND user_id=$2',
      [network_id, req.user.id]
    );
    await pool.query(
      `INSERT INTO network_checkins (id,network_id,user_id,name,place,status,leaving_at,activity_name,session_id,checked_in_at,updated_at)
       VALUES ($1,$2,$3,$4,$5,'active',$6,$7,$8,$9,$9)`,
      [uuid(), network_id, req.user.id, req.user.name, place, leaving_at||null, activity_name||null, session_id||null, now]
    );
    // Notify other members
    try {
      const members = await pool.query('SELECT nm.user_id FROM network_members nm WHERE nm.network_id=$1 AND nm.user_id!=$2',[network_id,req.user.id]);
      const tokens = await pool.query('SELECT expo_push_token FROM push_tokens WHERE user_id=ANY($1)',[members.rows.map(m=>m.user_id)]);
      if (tokens.rows.length) {
        const msgs = tokens.rows.map(t=>({to:t.expo_push_token,sound:'default',title:req.user.name+' checked in',body:'Now at '+place,data:{type:'checkin'}}));
        fetch('https://exp.host/--/api/v2/push/send',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(msgs)}).catch(()=>{});
      }
    } catch(e) {}
    // Post a system message into the chat feed
    try {
      await pool.query(
        'INSERT INTO network_messages (id,network_id,user_id,user_name,message,message_type,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [uuid(), network_id, req.user.id, req.user.name, req.user.name+' checked in at '+place, 'checkin', now]
      );
    } catch(e){}
    res.json({ success: true });
  } catch(e) { console.error('[checkin]', e.message); res.status(500).json({ error: e.message }); }
});

// DELETE /network/checkin
router.delete('/checkin', auth, async (req, res) => {
  try {
    const { network_id } = req.body;
    await pool.query('DELETE FROM network_checkins WHERE network_id=$1 AND user_id=$2', [network_id, req.user.id]);
    res.json({ success: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// GET /network/checkins/:networkId
router.get('/checkins/:networkId', auth, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT nc.*, u.profile_photo_url FROM network_checkins nc
       LEFT JOIN users u ON u.id=nc.user_id
       WHERE nc.network_id=$1 AND nc.status='active' ORDER BY nc.checked_in_at DESC`,
      [req.params.networkId]
    );
    res.json({ checkins: r.rows });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// POST /network/request  (BROADCAST to whole community, status=open)
router.post('/request', auth, async (req, res) => {
  try {
    const { network_id, place, kids, note, request_type, kid_id, kid_name,
      activity_name, activity_location, scheduled_time,
      request_date, pickup_time, drop_time } = req.body;
    const now = new Date().toISOString();
    await pool.query(
      `INSERT INTO network_requests
        (id,network_id,from_user_id,from_name,to_user_id,to_name,place,kids,note,
         status,request_type,kid_id,kid_name,activity_name,activity_location,
         scheduled_time,request_date,pickup_time,drop_time,responses,created_at,updated_at)
       VALUES ($1,$2,$3,$4,NULL,NULL,$5,$6,$7,'open',$8,$9,$10,$11,$12,$13,$14,$15,$16,'[]'::jsonb,$17,$17)`,
      [uuid(), network_id, req.user.id, req.user.name,
       place||'', JSON.stringify(kids||[]), note||'', request_type||'Pickup',
       kid_id||null, kid_name||null, activity_name||null, activity_location||null,
       scheduled_time||null, request_date||null, pickup_time||null, drop_time||null, now]
    );
    // Post a system message into the chat feed
    try {
      const _kid = kid_name ? (' for '+kid_name) : '';
      await pool.query(
        'INSERT INTO network_messages (id,network_id,user_id,user_name,message,message_type,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
        [uuid(), network_id, req.user.id, req.user.name, req.user.name+' requested a '+(request_type||'Pickup')+_kid, 'request', now]
      );
    } catch(e){}
    res.json({ success: true });
  } catch(e) { console.error('[request]', e.message); res.status(500).json({ error: e.message }); }
});

// POST /network/request/:id/accept  (any parent offers to help -> pending)
router.post('/request/:id/accept', auth, async (req, res) => {
  try {
    const now = new Date().toISOString();
    const r = await pool.query('SELECT responses FROM network_requests WHERE id=$1', [req.params.id]);
    if (r.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    const responses = r.rows[0].responses || [];
    if (!responses.find(x => x.user_id === req.user.id)) {
      responses.push({ user_id: req.user.id, name: req.user.name, action: 'accepted', at: now });
    }
    await pool.query(
      `UPDATE network_requests SET responses=$1, status='pending', updated_at=$2
        WHERE id=$3 AND status IN ('open','pending')`,
      [JSON.stringify(responses), now, req.params.id]
    );
    res.json({ success: true });
  } catch(e) { console.error('[accept]', e.message); res.status(500).json({ error: e.message }); }
});

// POST /network/request/:id/ignore  (parent dismisses for themselves)
router.post('/request/:id/ignore', auth, async (req, res) => {
  try {
    const now = new Date().toISOString();
    const r = await pool.query('SELECT responses FROM network_requests WHERE id=$1', [req.params.id]);
    if (r.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    const responses = r.rows[0].responses || [];
    const ex = responses.find(x => x.user_id === req.user.id);
    if (ex) { ex.action = 'ignored'; ex.at = now; }
    else responses.push({ user_id: req.user.id, name: req.user.name, action: 'ignored', at: now });
    await pool.query('UPDATE network_requests SET responses=$1, updated_at=$2 WHERE id=$3',
      [JSON.stringify(responses), now, req.params.id]);
    res.json({ success: true });
  } catch(e) { console.error('[ignore]', e.message); res.status(500).json({ error: e.message }); }
});

// POST /network/request/:id/complete  (requester OR confirmed helper closes it)
router.post('/request/:id/complete', auth, async (req, res) => {
  try {
    const now = new Date().toISOString();
    const r = await pool.query('SELECT from_user_id, accepted_by_id, status FROM network_requests WHERE id=$1', [req.params.id]);
    if (r.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    const row = r.rows[0];
    if (row.status !== 'confirmed') return res.status(400).json({ error: 'Only confirmed requests can be completed' });
    if (req.user.id !== row.from_user_id && req.user.id !== row.accepted_by_id)
      return res.status(403).json({ error: 'Only the requester or confirmed helper can complete' });
    await pool.query('UPDATE network_requests SET status=$1, updated_at=$2 WHERE id=$3', ['completed', now, req.params.id]);
    res.json({ success: true });
  } catch(e) { console.error('[complete]', e.message); res.status(500).json({ error: e.message }); }
});

// POST /network/request/:id/confirm  (requester locks in one helper -> confirmed)
router.post('/request/:id/confirm', auth, async (req, res) => {
  try {
    const { helper_id, helper_name } = req.body;
    const now = new Date().toISOString();
    const chk = await pool.query('SELECT from_user_id FROM network_requests WHERE id=$1', [req.params.id]);
    if (chk.rows.length === 0) return res.status(404).json({ error: 'Not found' });
    if (chk.rows[0].from_user_id !== req.user.id)
      return res.status(403).json({ error: 'Only the requester can confirm' });
    await pool.query(
      `UPDATE network_requests
        SET status='confirmed', accepted_by_id=$1, accepted_by_name=$2,
            to_user_id=$1, to_name=$2, updated_at=$3
        WHERE id=$4`,
      [helper_id, helper_name, now, req.params.id]
    );
    res.json({ success: true });
  } catch(e) { console.error('[confirm]', e.message); res.status(500).json({ error: e.message }); }
});

// PATCH /network/request/:id
router.patch('/request/:id', auth, async (req, res) => {
  try {
    const { status } = req.body;
    await pool.query('UPDATE network_requests SET status=$1,updated_at=$2 WHERE id=$3',
      [status, new Date().toISOString(), req.params.id]);
    res.json({ success: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// GET /network/requests/:networkId  (BROADCAST: all community requests + viewer flags)
router.get('/requests/:networkId', auth, async (req, res) => {
  try {
    const all = await pool.query(
      `SELECT * FROM network_requests
        WHERE network_id=$1 AND status IN ('open','pending','confirmed','completed')
        ORDER BY created_at DESC`,
      [req.params.networkId]
    );
    const me = req.user.id;
    const rows = all.rows.map(r => {
      const responses = r.responses || [];
      const mine = responses.find(x => x.user_id === me);
      return {
        ...r,
        is_mine: r.from_user_id === me,
        my_action: mine ? mine.action : null,
        offers: responses.filter(x => x.action === 'accepted'),
      };
    });
    // Split for convenience: sent = I created; feed = others' open requests
    const sent = rows.filter(r => r.is_mine);
    const feed = rows.filter(r => !r.is_mine);
    res.json({ requests: rows, sent, feed, incoming: feed });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// POST /network/message
router.post('/message', auth, async (req, res) => {
  try {
    const { network_id, message } = req.body;
    if (!message?.trim()) return res.status(400).json({ error: 'Message required' });
    await pool.query(
      'INSERT INTO network_messages (id,network_id,user_id,user_name,message,message_type,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [uuid(), network_id, req.user.id, req.user.name, message.trim(), 'text', new Date().toISOString()]
    );
    // clear typing flag for this user once a message is sent
    try { await pool.query('DELETE FROM network_typing WHERE network_id=$1 AND user_id=$2',[network_id, req.user.id]); } catch(e){}
    res.json({ success: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// GET /network/messages/:networkId
router.get('/messages/:networkId', auth, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT nm.*, u.profile_photo_url FROM network_messages nm
       LEFT JOIN users u ON u.id=nm.user_id
       WHERE nm.network_id=$1 ORDER BY nm.created_at ASC`,
      [req.params.networkId]
    );
    res.json({ messages: r.rows });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// GET /network/today-sessions — today's activity sessions w/ kid + full address
router.get('/today-sessions', auth, async (req, res) => {
  try {
    const familyId = req.user.family_id || req.user.familyId;
    const weekday = new Date().toLocaleDateString('en-US', { weekday: 'short' });
    const now = new Date();
    const todayStr = now.getFullYear() + '-' +
      String(now.getMonth() + 1).padStart(2, '0') + '-' +
      String(now.getDate()).padStart(2, '0');

    const sql = `
      SELECT s.id, s.kid_id, k.name AS kid_name, s.activity_name,
             s.org_name, s.street, s.city, s.state, s.zipcode,
             s.location, s.start_time, s.end_time,
             s.is_special_event, s.event_date, s.color
      FROM kid_activity_schedule s
      JOIN kids k ON k.id = s.kid_id
      WHERE s.family_id = $1 AND s.is_active = true
        AND (
          (COALESCE(s.is_special_event,false) = false AND s.days @> $2::jsonb)
          OR (s.is_special_event = true AND s.event_date = $3::date)
        )
      ORDER BY s.start_time ASC`;

    const params = [familyId, JSON.stringify([weekday]), todayStr];
    const { rows } = await pool.query(sql, params);

    const sessions = rows.map((r) => {
      const parts = [r.org_name, r.street, r.city, r.state, r.zipcode]
        .map((p) => (p == null ? '' : String(p).trim()))
        .filter((p) => p.length > 0);
      const fullAddress = parts.length > 0 ? parts.join(', ') : (r.location || '').trim();
      return {
        id: r.id, kid_id: r.kid_id, kid_name: r.kid_name,
        activity_name: r.activity_name, org_name: r.org_name,
        activity_location: fullAddress,
        start_time: r.start_time, end_time: r.end_time, color: r.color,
      };
    });

    res.json({ sessions });
  } catch (err) {
    console.error('today-sessions error:', err);
    res.status(500).json({ error: 'Failed to load today sessions' });
  }
});

// GET /network/hubs/:networkId
router.get('/hubs/:networkId', auth, async (req, res) => {
  try {
    const r = await pool.query(
      'SELECT * FROM network_hubs WHERE network_id=$1 AND is_active=true ORDER BY created_at ASC',
      [req.params.networkId]
    );
    res.json({ hubs: r.rows });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// POST /network/hubs
router.post('/hubs', auth, async (req, res) => {
  try {
    const { network_id, name, category, street, city, state, zipcode, location } = req.body;
    if (!network_id || !name) return res.status(400).json({ error: 'network_id and name required' });
    const id = uuid();
    await pool.query(
      'INSERT INTO network_hubs (id,network_id,name,category,street,city,state,zipcode,location,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [id, network_id, name, category||'other', street||null, city||null, state||null, zipcode||null, location||null, req.user.id]
    );
    res.status(201).json({ hub: { id, name, category, location } });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// DELETE /network/hubs/:id
router.delete('/hubs/:id', auth, async (req, res) => {
  try {
    await pool.query('UPDATE network_hubs SET is_active=false WHERE id=$1', [req.params.id]);
    res.json({ success: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});


// POST /network/heartbeat — update last_seen
router.post('/heartbeat', auth, async (req, res) => {
  try {
    await pool.query('UPDATE network_members SET last_seen=NOW() WHERE user_id=$1',[req.user.id]);
    res.json({ success: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});
// POST /network/typing  — record that this user is currently typing
router.post('/typing', auth, async (req, res) => {
  try {
    const { network_id } = req.body;
    await pool.query(
      `INSERT INTO network_typing (network_id,user_id,user_name,updated_at)
       VALUES ($1,$2,$3,NOW())
       ON CONFLICT (network_id,user_id) DO UPDATE SET updated_at=NOW()`,
      [network_id, req.user.id, req.user.name]
    );
    res.json({ success: true });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// GET /network/typing/:networkId — who is typing (active in last 6s, excluding me)
router.get('/typing/:networkId', auth, async (req, res) => {
  try {
    const r = await pool.query(
      `SELECT user_id, user_name FROM network_typing
        WHERE network_id=$1 AND user_id != $2 AND updated_at > NOW() - INTERVAL '6 seconds'`,
      [req.params.networkId, req.user.id]
    );
    res.json({ typing: r.rows });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// POST /network/post-session-events — post a chat message for each of today's
// activity sessions, once per session per day (client-triggered, dedup guarded).
router.post('/post-session-events', auth, async (req, res) => {
  try {
    const { network_id } = req.body;
    const familyId = req.user.family_id || req.user.familyId;
    const weekday = new Date().toLocaleDateString('en-US', { weekday: 'short' });
    const now = new Date();
    const todayStr = now.getFullYear() + '-' +
      String(now.getMonth()+1).padStart(2,'0') + '-' +
      String(now.getDate()).padStart(2,'0');

    const sql = `
      SELECT s.id, s.activity_name, s.start_time, k.name AS kid_name
      FROM kid_activity_schedule s
      JOIN kids k ON k.id = s.kid_id
      WHERE s.family_id = $1 AND s.is_active = true
        AND (
          (COALESCE(s.is_special_event,false) = false AND s.days @> $2::jsonb)
          OR (s.is_special_event = true AND s.event_date = $3::date)
        )`;
    const { rows } = await pool.query(sql, [familyId, JSON.stringify([weekday]), todayStr]);

    let posted = 0;
    for (const s of rows) {
      const refKey = 'session:' + s.id + ':' + todayStr;
      const exists = await pool.query(
        'SELECT 1 FROM network_messages WHERE network_id=$1 AND ref_key=$2 LIMIT 1',
        [network_id, refKey]
      );
      if (exists.rows.length) continue;
      const timePart = s.start_time ? (' at ' + s.start_time) : '';
      const body = s.activity_name + ' for ' + s.kid_name + ' is scheduled today' + timePart;
      await pool.query(
        'INSERT INTO network_messages (id,network_id,user_id,user_name,message,message_type,ref_key,created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [uuid(), network_id, req.user.id, req.user.name, body, 'event', refKey, new Date().toISOString()]
      );
      posted++;
    }
    res.json({ success: true, posted });
  } catch(e) { console.error('[post-session-events]', e.message); res.status(500).json({ error: e.message }); }
});

// GET /network/week-sessions — next 7 days of activity sessions w/ kid + address
router.get('/week-sessions', auth, async (req, res) => {
  try {
    const familyId = req.user.family_id || req.user.familyId;
    const daysAhead = Math.min(parseInt(req.query.days) || 7, 14);
    const today = new Date();
    const out = [];

    // Pull all active schedules once, then expand per day in JS.
    const { rows } = await pool.query(
      `SELECT s.id, s.kid_id, k.name AS kid_name, s.activity_name,
              s.org_name, s.street, s.city, s.state, s.zipcode,
              s.location, s.start_time, s.end_time, s.days,
              s.is_special_event, s.event_date, s.color
       FROM kid_activity_schedule s
       JOIN kids k ON k.id = s.kid_id
       WHERE s.family_id = $1 AND s.is_active = true`,
      [familyId]
    );

    const addr = (r) => {
      const parts = [r.org_name, r.street, r.city, r.state, r.zipcode]
        .map(p => (p == null ? '' : String(p).trim())).filter(p => p.length > 0);
      return parts.length ? parts.join(', ') : (r.location || '').trim();
    };

    for (let i = 0; i < daysAhead; i++) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
      const weekday = d.toLocaleDateString('en-US', { weekday: 'short' });
      const dateStr = d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
      for (const r of rows) {
        let match = false;
        // Recurring-day match (works even if a row is also flagged special).
        let days = r.days;
        if (typeof days === 'string') { try { days = JSON.parse(days); } catch { days = []; } }
        if (Array.isArray(days) && days.includes(weekday)) match = true;
        // Special-event date match (robust date parse).
        if (!match && r.is_special_event && r.event_date) {
          const ed = new Date(r.event_date);
          if (!isNaN(ed)) {
            const evStr = ed.getFullYear() + '-' + String(ed.getMonth()+1).padStart(2,'0') + '-' + String(ed.getDate()).padStart(2,'0');
            if (evStr === dateStr) match = true;
          }
        }
        if (!match) continue;
        out.push({
          id: r.id + ':' + dateStr,
          schedule_id: r.id,
          kid_id: r.kid_id, kid_name: r.kid_name,
          activity_name: r.activity_name, org_name: r.org_name,
          activity_location: addr(r),
          date: dateStr, start_time: r.start_time, end_time: r.end_time,
          is_special_event: !!r.is_special_event, color: r.color,
        });
      }
    }

    // Sort by date then start_time.
    out.sort((a,b) => (a.date+ (a.start_time||'')).localeCompare(b.date + (b.start_time||'')));
    res.json({ sessions: out });
  } catch (err) {
    console.error('week-sessions error:', err);
    res.status(500).json({ error: 'Failed to load week sessions' });
  }
});

module.exports = router;
