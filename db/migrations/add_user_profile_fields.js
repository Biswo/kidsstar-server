'use strict';
const db = require('../index');

async function migrate() {
  const cols = [
    'dob TEXT', 'gender TEXT', 'state TEXT', 'zipcode TEXT',
    'address TEXT', 'language TEXT', 'country TEXT', 'city TEXT',
    'relationship TEXT', 'phone TEXT', 'first_name TEXT', 'last_name TEXT',
    'display_name TEXT', 'notifications_enabled INTEGER', 'newsletter INTEGER',
    'profile_complete INTEGER', 'timezone TEXT'
  ];
  for (const col of cols) {
    const name = col.split(' ')[0];
    try {
      await db.run(`ALTER TABLE users ADD COLUMN IF NOT EXISTS ${col}`);
      console.log('[migration] Added column:', name);
    } catch(e) {
      console.log('[migration] Column exists:', name);
    }
  }
}

migrate().catch(console.error);
