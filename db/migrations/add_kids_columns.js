'use strict';
const db = require('../index');
async function migrate() {
  const cols = ['photo_url TEXT', 'is_special_needs INTEGER DEFAULT 0', 'special_needs_type TEXT DEFAULT none', 'blood_type TEXT', 'allergies TEXT', 'color TEXT'];
  for (const col of cols) {
    const name = col.split(' ')[0];
    try {
      await db.run(`ALTER TABLE kids ADD COLUMN IF NOT EXISTS ${col}`);
      console.log('[migration] Added kids column:', name);
    } catch(e) { console.log('[migration] Exists:', name); }
  }
}
migrate().catch(console.error);
