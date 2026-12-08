import fs from 'node:fs';
import { neon } from '@neondatabase/serverless';
const sql = neon(process.env.DATABASE_URL);
const text = fs.readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8');
for (const stmt of text.split(/;\s*$/m).map((s) => s.replace(/--.*$/gm, '').trim()).filter(Boolean)) await sql.query(stmt);
console.log('schema applied');
