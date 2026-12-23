// The `release:` command. Deku runs it before every rollout, rollbacks included, so it has to be safe to repeat.
import { db, version } from './env.ts';

if (!db) {
  console.log('No Postgres linked, so there is nothing to migrate.');
  process.exit(0);
}

await db`CREATE TABLE IF NOT EXISTS releases (
  id serial PRIMARY KEY, version text NOT NULL, ran_at timestamptz NOT NULL DEFAULT now())`;
await db`CREATE TABLE IF NOT EXISTS ticks (
  id serial PRIMARY KEY, ran_at timestamptz NOT NULL DEFAULT now())`;
await db`INSERT INTO releases (version) VALUES (${version})`;
console.log(`Release ${version} migrated.`);
process.exit(0);
