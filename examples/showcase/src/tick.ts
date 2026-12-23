// The scheduled job: `deku cron add showcase '* * * * *' 'bun src/tick.ts'`.
import { db } from './env.ts';

if (!db) throw new Error('Link Postgres first: the job records each run there.');
await db`INSERT INTO ticks DEFAULT VALUES`;
await db`DELETE FROM ticks WHERE ran_at < now() - interval '1 day'`;
console.log('Scheduled job ran.');
process.exit(0);
