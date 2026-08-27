'use strict';
const express = require('express');
const { v4: uuid } = require('uuid');
const db = require('../db');
const { protect } = require('../middleware/auth');

const router = express.Router();
const fid = req => req.user.family_id;

router.use(protect);

// ── Helper ────────────────────────────────────────────────
function contactFields(body) {
  const {
    name, type, speciality, clinic, phone, email, address, notes,
    patient_type, insurance_provider, insurance_notes,
    hours_text, is_open, is_public, latitude, longitude, website
  } = body;
  return {
    name, type, speciality, clinic, phone, email, address, notes,
    patient_type: patient_type || 'both',
    insurance_provider: insurance_provider || null,
    insurance_notes: insurance_notes || null,
    hours_text: hours_text || null,
    is_open: is_open ? true : false,
    is_public: is_public ? true : false,
    latitude: latitude || null,
    longitude: longitude || null,
    website: website || null,
  };
}

// ── Private Contacts (family) ─────────────────────────────

// GET /health/contacts — family contacts
router.get('/contacts', async (req, res) => {
  try {
    const contacts = await db.all(
      'SELECT * FROM health_contacts WHERE family_id=? ORDER BY type,name',
      fid(req)
    );
    res.json({ contacts });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// POST /health/contacts — add contact
router.post('/contacts', async (req, res) => {
  try {
    const { name, type } = req.body;
    if (!name || !type) return res.status(400).json({ error: 'name and type required' });
    const f = contactFields(req.body);
    const id = uuid();
    await db.query(
      `INSERT INTO health_contacts
         (id, family_id, name, type, speciality, clinic, phone, email, address, notes,
          patient_type, insurance_provider, insurance_notes, hours_text, is_open,
          is_public, latitude, longitude, website)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
      [id, fid(req), f.name, type, f.speciality||null, f.clinic||null, f.phone||null,
       f.email||null, f.address||null, f.notes||null, f.patient_type,
       f.insurance_provider, f.insurance_notes, f.hours_text, f.is_open,
       f.is_public, f.latitude, f.longitude, f.website]
    );
    const contact = await db.get('SELECT * FROM health_contacts WHERE id=?', id);
    res.status(201).json({ contact });
  } catch(e) {
    console.error('[POST contacts]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// PUT /health/contacts/:id — update contact
router.put('/contacts/:id', async (req, res) => {
  try {
    const c = await db.get('SELECT id FROM health_contacts WHERE id=? AND family_id=?', req.params.id, fid(req));
    if (!c) return res.status(404).json({ error: 'Contact not found' });
    const f = contactFields(req.body);
    await db.query(
      `UPDATE health_contacts SET
         name=COALESCE($1,name), type=COALESCE($2,type), speciality=$3, clinic=$4,
         phone=$5, email=$6, address=$7, notes=$8, patient_type=$9,
         insurance_provider=$10, insurance_notes=$11, hours_text=$12,
         is_open=$13, is_public=$14, latitude=$15, longitude=$16, website=$17
       WHERE id=$18`,
      [f.name||null, req.body.type||null, f.speciality, f.clinic, f.phone, f.email,
       f.address, f.notes, f.patient_type, f.insurance_provider, f.insurance_notes,
       f.hours_text, f.is_open, f.is_public, f.latitude, f.longitude, f.website,
       req.params.id]
    );
    res.json({ message: 'Updated', contact: await db.get('SELECT * FROM health_contacts WHERE id=?', req.params.id) });
  } catch(e) {
    console.error('[PUT contacts]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// PATCH /health/contacts/:id/toggle — toggle open/closed
router.patch('/contacts/:id/toggle', async (req, res) => {
  try {
    const c = await db.get('SELECT * FROM health_contacts WHERE id=? AND family_id=?', req.params.id, fid(req));
    if (!c) return res.status(404).json({ error: 'Contact not found' });
    await db.query('UPDATE health_contacts SET is_open=$1 WHERE id=$2', [!c.is_open, req.params.id]);
    res.json({ is_open: !c.is_open });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// DELETE /health/contacts/:id
router.delete('/contacts/:id', async (req, res) => {
  try {
    await db.run('DELETE FROM health_contacts WHERE id=? AND family_id=?', req.params.id, fid(req));
    res.json({ message: 'Deleted' });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ── Public Directory ──────────────────────────────────────

// GET /health/directory — public contacts, auto-filtered by user's city/state
router.get('/directory', async (req, res) => {
  try {
    const { type, patient_type, open_only, q, address, all } = req.query;

    // Get user's city/state for auto-filtering
    let userCity = null;
    let userState = null;
    try {
      const userRow = await db.get('SELECT city, state FROM users WHERE id=?', req.user.id);
      if (userRow) {
        userCity  = (userRow.city  || '').trim().toLowerCase();
        userState = (userRow.state || '').trim().toLowerCase();
      }
    } catch(e) {}

    let sql = "SELECT * FROM health_contacts WHERE is_public=true";
    const params = [];

    // Auto-filter by user location unless 'all=true' or explicit address search
    if (!all && !address && (userCity || userState)) {
      const locationTerms = [userCity, userState].filter(Boolean);
      if (locationTerms.length > 0) {
        const locationOr = locationTerms.map(() => `LOWER(address) LIKE $${params.length + locationTerms.indexOf(locationTerms[locationTerms.length-1]) + 1}`);
        // Build OR conditions for each location term
        const orClauses = locationTerms.map((term, i) => {
          params.push(`%${term}%`);
          return `LOWER(address) LIKE $${params.length}`;
        });
        sql += ` AND (${orClauses.join(' OR ')})`;
      }
    }

    if (type && type !== 'all') { sql += ` AND type=$${params.length+1}`; params.push(type); }
    if (patient_type && patient_type !== 'all') {
      sql += ` AND (patient_type=$${params.length+1} OR patient_type='both')`;
      params.push(patient_type);
    }
    if (open_only === 'true') { sql += ` AND is_open=true`; }
    if (q) {
      sql += ` AND (LOWER(name) LIKE $${params.length+1} OR LOWER(clinic) LIKE $${params.length+1} OR LOWER(speciality) LIKE $${params.length+1})`;
      params.push(`%${q.toLowerCase()}%`);
    }
    if (address) {
      sql += ` AND LOWER(address) LIKE $${params.length+1}`;
      params.push(`%${address.toLowerCase()}%`);
    }

    sql += ' ORDER BY is_open DESC, name ASC';
    const contacts = await db.all(sql, ...params);

    res.json({
      contacts,
      filtered_by: (!all && !address && (userCity || userState)) ? { city: userCity, state: userState } : null,
    });
  } catch(e) {
    console.error('[GET directory]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ── Medical Records ───────────────────────────────────────
router.get('/medical/:kidId',    async (req, res) => {
  try {
    const r = await db.get('SELECT * FROM medical_records WHERE kid_id=? AND family_id=?', req.params.kidId, fid(req));
    const visits = await db.all('SELECT * FROM medical_visits WHERE kid_id=? AND family_id=? ORDER BY date DESC, created_at DESC', req.params.kidId, fid(req)).catch(() => []);
    res.json({ record: r || null, records: visits || [] });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

router.post('/medical/:kidId',   async (req, res) => {
  try {
    const { type, doctor, clinic, diagnosis, date, follow_up, notes } = req.body;
    if (!type || !date) return res.status(400).json({ error: 'type and date required' });
    const id = uuid();
    await db.run(
      'INSERT INTO medical_visits (id,kid_id,family_id,type,doctor,clinic,diagnosis,date,follow_up,notes,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      id, req.params.kidId, fid(req), type, doctor||null, clinic||null, diagnosis||null, date, follow_up||null, notes||null, new Date().toISOString()
    );
    res.status(201).json({ record: await db.get('SELECT * FROM medical_visits WHERE id=?', id) });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

router.delete('/medical/:id',    async (req, res) => {
  try {
    await db.run('DELETE FROM medical_visits WHERE id=? AND family_id=?', req.params.id, fid(req));
    res.json({ message: 'Deleted' });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ── Vaccinations ──────────────────────────────────────────
router.get('/vaccinations/:kidId',   async (req, res) => res.json({ vaccinations: await db.all('SELECT * FROM vaccinations WHERE kid_id=? ORDER BY date DESC', req.params.kidId) }));
router.post('/vaccinations/:kidId',  async (req, res) => {
  const { vaccine, dose, date, given_by, lot_number, notes } = req.body;
  if (!vaccine || !date) return res.status(400).json({ error: 'vaccine,date required' });
  const id = uuid();
  await db.run('INSERT INTO vaccinations (id,kid_id,family_id,vaccine,dose,date,given_by,lot_number,notes) VALUES (?,?,?,?,?,?,?,?,?)', id, req.params.kidId, fid(req), vaccine, dose||null, date, given_by||null, lot_number||null, notes||null);
  res.status(201).json({ vaccination: await db.get('SELECT * FROM vaccinations WHERE id=?', id) });
});
router.delete('/vaccinations/:id',   async (req, res) => { await db.run('DELETE FROM vaccinations WHERE id=? AND family_id=?', req.params.id, fid(req)); res.json({ message:'Deleted' }); });

// ── Appointments ──────────────────────────────────────────
router.get('/appointments/:kidId',   async (req, res) => res.json({ appointments: await db.all("SELECT * FROM appointments WHERE kid_id=? ORDER BY date ASC", req.params.kidId) }));
router.post('/appointments/:kidId',  async (req, res) => {
  const { title, type, doctor, date, time, notes } = req.body;
  if (!title || !date) return res.status(400).json({ error: 'title,date required' });
  const id = uuid();
  await db.run("INSERT INTO appointments (id,kid_id,family_id,title,type,doctor,date,time,status,notes) VALUES (?,?,?,?,?,?,?,?,'upcoming',?)", id, req.params.kidId, fid(req), title, type||'checkup', doctor||null, date, time||null, notes||null);
  res.status(201).json({ appointment: await db.get('SELECT * FROM appointments WHERE id=?', id) });
});
router.put('/appointments/:id',      async (req, res) => { const { status, notes } = req.body; await db.run('UPDATE appointments SET status=COALESCE(?,status),notes=COALESCE(?,notes) WHERE id=? AND family_id=?', status||null, notes||null, req.params.id, fid(req)); res.json({ message:'Updated' }); });
router.delete('/appointments/:id',   async (req, res) => { await db.run('DELETE FROM appointments WHERE id=? AND family_id=?', req.params.id, fid(req)); res.json({ message:'Deleted' }); });

// ── Medications ───────────────────────────────────────────
router.get('/medications/:kidId',    async (req, res) => res.json({ medications: await db.all('SELECT * FROM medications WHERE kid_id=? ORDER BY is_active DESC,name', req.params.kidId) }));
router.post('/medications/:kidId',   async (req, res) => {
  const { name, type, dosage, frequency, prescribed_by, is_active=1, notes } = req.body;
  if (!name) return res.status(400).json({ error: 'name required' });
  const id = uuid();
  await db.run('INSERT INTO medications (id,kid_id,family_id,name,type,dosage,frequency,prescribed_by,is_active,notes) VALUES (?,?,?,?,?,?,?,?,?,?)', id, req.params.kidId, fid(req), name, type||null, dosage||null, frequency||null, prescribed_by||null, is_active?1:0, notes||null);
  res.status(201).json({ medication: await db.get('SELECT * FROM medications WHERE id=?', id) });
});
router.put('/medications/:id',       async (req, res) => { const { is_active, notes, dosage } = req.body; await db.run('UPDATE medications SET is_active=COALESCE(?,is_active),notes=COALESCE(?,notes),dosage=COALESCE(?,dosage) WHERE id=? AND family_id=?', is_active!=null?is_active?1:0:null, notes||null, dosage||null, req.params.id, fid(req)); res.json({ message:'Updated' }); });
router.delete('/medications/:id',    async (req, res) => { await db.run('DELETE FROM medications WHERE id=? AND family_id=?', req.params.id, fid(req)); res.json({ message:'Deleted' }); });

// ── Growth ────────────────────────────────────────────────
router.get('/growth/:kidId',         async (req, res) => res.json({ growth: await db.all('SELECT * FROM growth_records WHERE kid_id=? ORDER BY date DESC', req.params.kidId) }));
router.post('/growth/:kidId',        async (req, res) => {
  const { date, height_cm, weight_kg, notes } = req.body;
  if (!date) return res.status(400).json({ error: 'date required' });
  const id = uuid();
  await db.run('INSERT INTO growth_records (id,kid_id,family_id,date,height_cm,weight_kg,notes) VALUES (?,?,?,?,?,?,?)', id, req.params.kidId, fid(req), date, height_cm||null, weight_kg||null, notes||null);
  res.status(201).json({ message: 'Growth record added' });
});


// ── Allergies (stored in medical_records.allergies_json) ──
router.get('/allergies/:kidId', async (req, res) => {
  try {
    const r = await db.get('SELECT allergies_json FROM medical_records WHERE kid_id=? AND family_id=?', req.params.kidId, fid(req));
    const allergies = r ? JSON.parse(r.allergies_json || '[]') : [];
    res.json({ allergies });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

router.post('/allergies/:kidId', async (req, res) => {
  try {
    const { name, severity='Mild', reaction='', treatment='', notes='' } = req.body;
    if (!name) return res.status(400).json({ error: 'Name required' });
    const r = await db.get('SELECT * FROM medical_records WHERE kid_id=? AND family_id=?', req.params.kidId, fid(req));
    const allergies = r ? JSON.parse(r.allergies_json || '[]') : [];
    const newAllergy = { id: 'alg_' + Date.now(), name, severity, reaction, treatment, notes, created_at: new Date().toISOString() };
    allergies.push(newAllergy);
    if (r) {
      await db.run('UPDATE medical_records SET allergies_json=?,updated_at=? WHERE kid_id=? AND family_id=?', JSON.stringify(allergies), new Date().toISOString(), req.params.kidId, fid(req));
    } else {
      await db.run('INSERT INTO medical_records (id,kid_id,family_id,allergies_json,conditions_json,updated_at) VALUES (?,?,?,?,?,?)', 'mr_'+Date.now(), req.params.kidId, fid(req), JSON.stringify(allergies), '[]', new Date().toISOString());
    }
    res.status(201).json({ allergy: newAllergy });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

router.put('/allergies/:id', async (req, res) => {
  try {
    const { name, severity, reaction, treatment, notes } = req.body;
    const records = await db.all('SELECT * FROM medical_records WHERE family_id=?', fid(req));
    for (const r of records) {
      const allergies = JSON.parse(r.allergies_json || '[]');
      const idx = allergies.findIndex(a => a.id === req.params.id);
      if (idx > -1) {
        allergies[idx] = { ...allergies[idx], name: name||allergies[idx].name, severity: severity||allergies[idx].severity, reaction: reaction||allergies[idx].reaction, treatment: treatment||allergies[idx].treatment, notes: notes||allergies[idx].notes };
        await db.run('UPDATE medical_records SET allergies_json=?,updated_at=? WHERE id=?', JSON.stringify(allergies), new Date().toISOString(), r.id);
        return res.json({ message: 'Updated', allergy: allergies[idx] });
      }
    }
    res.status(404).json({ error: 'Allergy not found' });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

router.delete('/allergies/:id', async (req, res) => {
  try {
    const records = await db.all('SELECT * FROM medical_records WHERE family_id=?', fid(req));
    for (const r of records) {
      const allergies = JSON.parse(r.allergies_json || '[]');
      const filtered = allergies.filter(a => a.id !== req.params.id);
      if (filtered.length !== allergies.length) {
        await db.run('UPDATE medical_records SET allergies_json=? WHERE id=?', JSON.stringify(filtered), r.id);
        return res.json({ message: 'Deleted' });
      }
    }
    res.status(404).json({ error: 'Not found' });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ── Conditions (stored in medical_records.conditions_json) ──
router.get('/conditions/:kidId', async (req, res) => {
  try {
    const r = await db.get('SELECT conditions_json FROM medical_records WHERE kid_id=? AND family_id=?', req.params.kidId, fid(req));
    const conditions = r ? JSON.parse(r.conditions_json || '[]') : [];
    res.json({ conditions });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

router.post('/conditions/:kidId', async (req, res) => {
  try {
    const { name, status='Ongoing', diagnosed_date='', doctor='', notes='' } = req.body;
    if (!name) return res.status(400).json({ error: 'Name required' });
    const r = await db.get('SELECT * FROM medical_records WHERE kid_id=? AND family_id=?', req.params.kidId, fid(req));
    const conditions = r ? JSON.parse(r.conditions_json || '[]') : [];
    const newCondition = { id: 'con_' + Date.now(), name, status, diagnosed_date, doctor, notes, created_at: new Date().toISOString() };
    conditions.push(newCondition);
    if (r) {
      await db.run('UPDATE medical_records SET conditions_json=?,updated_at=? WHERE kid_id=? AND family_id=?', JSON.stringify(conditions), new Date().toISOString(), req.params.kidId, fid(req));
    } else {
      await db.run('INSERT INTO medical_records (id,kid_id,family_id,allergies_json,conditions_json,updated_at) VALUES (?,?,?,?,?,?)', 'mr_'+Date.now(), req.params.kidId, fid(req), '[]', JSON.stringify(conditions), new Date().toISOString());
    }
    res.status(201).json({ condition: newCondition });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

router.put('/conditions/:id', async (req, res) => {
  try {
    const { name, status, diagnosed_date, doctor, notes } = req.body;
    const records = await db.all('SELECT * FROM medical_records WHERE family_id=?', fid(req));
    for (const r of records) {
      const conditions = JSON.parse(r.conditions_json || '[]');
      const idx = conditions.findIndex(c => c.id === req.params.id);
      if (idx > -1) {
        conditions[idx] = { ...conditions[idx], name: name||conditions[idx].name, status: status||conditions[idx].status, diagnosed_date: diagnosed_date||conditions[idx].diagnosed_date, doctor: doctor||conditions[idx].doctor, notes: notes||conditions[idx].notes };
        await db.run('UPDATE medical_records SET conditions_json=?,updated_at=? WHERE id=?', JSON.stringify(conditions), new Date().toISOString(), r.id);
        return res.json({ message: 'Updated', condition: conditions[idx] });
      }
    }
    res.status(404).json({ error: 'Condition not found' });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

router.delete('/conditions/:id', async (req, res) => {
  try {
    const records = await db.all('SELECT * FROM medical_records WHERE family_id=?', fid(req));
    for (const r of records) {
      const conditions = JSON.parse(r.conditions_json || '[]');
      const filtered = conditions.filter(c => c.id !== req.params.id);
      if (filtered.length !== conditions.length) {
        await db.run('UPDATE medical_records SET conditions_json=? WHERE id=?', JSON.stringify(filtered), r.id);
        return res.json({ message: 'Deleted' });
      }
    }
    res.status(404).json({ error: 'Not found' });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

// ── Blood Type ──
router.put('/medical/:kidId/blood-type', async (req, res) => {
  try {
    const { blood_type } = req.body;
    const r = await db.get('SELECT id FROM medical_records WHERE kid_id=? AND family_id=?', req.params.kidId, fid(req));
    if (r) {
      await db.run('UPDATE medical_records SET blood_type=?,updated_at=? WHERE kid_id=? AND family_id=?', blood_type, new Date().toISOString(), req.params.kidId, fid(req));
    } else {
      await db.run('INSERT INTO medical_records (id,kid_id,family_id,blood_type,allergies_json,conditions_json,updated_at) VALUES (?,?,?,?,?,?,?)', 'mr_'+Date.now(), req.params.kidId, fid(req), blood_type, '[]', '[]', new Date().toISOString());
    }
    res.json({ message: 'Updated', blood_type });
  } catch(e) { res.status(500).json({ error: e.message }); }
});

module.exports = router;
