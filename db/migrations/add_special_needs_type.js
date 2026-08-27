const db = require('../index');
async function run() {
  await db.run("ALTER TABLE kids ADD COLUMN IF NOT EXISTS special_needs_type TEXT");
  await db.run("ALTER TABLE kids ADD COLUMN IF NOT EXISTS blood_type TEXT");
  await db.run("ALTER TABLE kids ADD COLUMN IF NOT EXISTS allergies TEXT");
  await db.run("ALTER TABLE kids ADD COLUMN IF NOT EXISTS color TEXT");
  console.log('Migration done');
}
run();
