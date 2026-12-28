/* eslint-disable no-console */
const path = require('path');
const fs = require('fs');
const dotenv = require('dotenv');
const { Pool } = require('pg');

dotenv.config({ path: path.join(__dirname, '..', '.env') });
dotenv.config({ path: path.join(__dirname, '..', '..', '.env') });

const connectionString = require('../db').connectionString({ direct: true });

if (!connectionString) {
  console.error('Missing POSTGRES_URL, DATABASE_URL or a LISS-prefixed database URL.');
  process.exit(1);
}

const ssl = (process.env.NODE_ENV === 'production' || process.env.VERCEL === '1')
  ? { rejectUnauthorized: false }
  : undefined;

const pool = new Pool({ connectionString, ssl });

async function main() {
  const schemaPath = path.join(__dirname, '..', 'sql', 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  await pool.query(sql);
  console.log('Database schema applied successfully.');
}

main()
  .then(() => pool.end())
  .catch((err) => {
    console.error('Failed to apply schema:', err);
    pool.end().finally(() => process.exit(1));
  });
