import { appendFile, readFile } from 'node:fs/promises';
import { db, environment, host, note, redis, REPLICAS_KEY, version, WORKER_KEY } from './env.ts';

/** `unknown`: the service this check reads from is down, which says nothing about the feature itself. */
export type State = 'working' | 'waiting' | 'off' | 'unknown' | 'failed';

export interface Check {
  id: string;
  group: string;
  name: string;
  state: State;
  result: string;
  command: string;
}

export interface Release {
  version: string;
  at: string;
  /** An earlier version that came back after a different one, which is what a rollback does. */
  returned: boolean;
}

export interface Report {
  version: string;
  host: string;
  checkedAt: string;
  checks: Check[];
  releases: Release[];
}

const STARTS_FILE = '/data/starts.log';
const started = Date.now();

/** Record this start on the mounted volume. The count only survives deploys when a volume is there. */
export async function recordStart() {
  await appendFile(STARTS_FILE, `${new Date().toISOString()} ${version} ${host}\n`).catch(() => {});
}

export async function announceReplica() {
  if (!redis) return;
  await redis.send('ZADD', [REPLICAS_KEY, String(Date.now()), host]);
  await redis.send('ZREMRANGEBYSCORE', [REPLICAS_KEY, '-inf', String(Date.now() - 60_000)]);
}

const count = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

function ago(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 2) return 'just now';
  if (seconds < 90) return `${seconds} seconds ago`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} minutes ago`;
  if (seconds < 129_600) return `${Math.round(seconds / 3600)} hours ago`;
  return `${Math.round(seconds / 86_400)} days ago`;
}

type Outcome = [State, string];

/** Give up on a service that does not answer, so a dead one cannot hang the page. */
function within<T>(ms: number, work: Promise<T>): Promise<T> {
  const { promise, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => reject(new Error(`no answer within ${ms} ms`)), ms);
  return Promise.race([work, promise]).finally(() => clearTimeout(timer));
}

/** Run one check. Errors go to the log, not the page, because the page is public. */
async function attempt(
  service: string,
  run: () => Promise<Outcome>,
  dependent = false,
): Promise<Outcome> {
  try {
    return await within(2500, run());
  } catch (error) {
    console.error(`${service} did not answer:`, error);
    return dependent
      ? ['unknown', `Cannot tell, because ${service} did not answer.`]
      : ['failed', `${service} did not answer.`];
  }
}

async function web(): Promise<Outcome> {
  const up = `This one started ${ago(Date.now() - started)}.`;
  if (!redis) return ['working', up];
  // The page itself proves this one works, so an unreachable Redis only costs the count.
  const counting = redis.send('ZCOUNT', [REPLICAS_KEY, String(Date.now() - 15_000), '+inf']);
  const live = await within(1500, counting).then(Number, () => 0);
  return ['working', live ? `${count(live, 'copy', 'copies')} running. ${up}` : up];
}

async function worker(): Promise<Outcome> {
  if (!redis) return ['off', 'Needs Redis to report in.'];
  const raw = await redis.get(WORKER_KEY);
  if (!raw) return ['waiting', 'Has not reported in yet.'];
  const silent = Date.now() - JSON.parse(raw).at;
  return silent < 20_000
    ? ['working', `Reported in ${ago(silent)}.`]
    : ['failed', `Last reported in ${ago(silent)}.`];
}

async function migrations(): Promise<Outcome> {
  if (!db) return ['off', 'Needs Postgres to record its runs.'];
  const [row] = await db`SELECT count(*)::int AS runs, max(ran_at) AS last FROM releases`;
  return ['working', `${count(row.runs, 'run', 'runs')}, latest ${ago(Date.now() - row.last.getTime())}.`];
}

async function schedule(): Promise<Outcome> {
  if (!db) return ['off', 'Needs Postgres to record its runs.'];
  const [row] = await db`SELECT count(*)::int AS runs, max(ran_at) AS last FROM ticks`;
  if (!row.runs) return ['waiting', 'Has not run yet.'];
  const silent = Date.now() - row.last.getTime();
  const runs = count(row.runs, 'run', 'runs');
  return [silent < 180_000 ? 'working' : 'failed', `${runs} in the last day, latest ${ago(silent)}.`];
}

async function postgres(): Promise<Outcome> {
  if (!db) return ['off', 'No database linked.'];
  const before = performance.now();
  const [row] = await db`SELECT current_setting('server_version') AS version`;
  const ms = Math.max(1, Math.round(performance.now() - before));
  return ['working', `Postgres ${row.version} answered in ${ms} ms.`];
}

async function cache(): Promise<Outcome> {
  if (!redis) return ['off', 'No Redis linked.'];
  const before = performance.now();
  await redis.send('PING', []);
  const ms = Math.max(1, Math.round(performance.now() - before));
  return ['working', `Redis answered in ${ms} ms.`];
}

async function storage(): Promise<Outcome> {
  const lines = await readFile(STARTS_FILE, 'utf8').catch(() => null);
  if (lines === null) return ['off', 'No directory mounted at /data.'];
  const starts = lines.trim().split('\n').length;
  return ['working', `A file on the server has counted ${count(starts, 'start', 'starts')} across deploys.`];
}

async function limits(): Promise<Outcome> {
  const raw = await readFile('/sys/fs/cgroup/memory.max', 'utf8')
    .catch(() => readFile('/sys/fs/cgroup/memory/memory.limit_in_bytes', 'utf8'))
    .catch(() => 'max');
  const bytes = Number(raw.trim());
  // Docker writes "max", or a number near 2^63 on cgroup v1, when there is no limit.
  if (!Number.isFinite(bytes) || bytes > 2 ** 60) return ['off', 'No memory limit set.'];
  return ['working', `This process may use up to ${Math.round(bytes / 1024 ** 2)} MB of memory.`];
}

async function readReleases(): Promise<Release[]> {
  if (!db) return [];
  const query = db`
    SELECT version, ran_at,
      row_number() OVER (PARTITION BY version ORDER BY id) > 1
        AND lag(version) OVER (ORDER BY id) <> version AS returned
    FROM releases ORDER BY id DESC LIMIT 5`;
  const rows = await within(2500, Promise.resolve(query)).catch(() => []);
  return rows.map((row: { version: string; ran_at: Date; returned: boolean }) => ({
    version: row.version,
    at: row.ran_at.toISOString(),
    returned: row.returned,
  }));
}

async function build(): Promise<Report> {
  const [results, releases] = await Promise.all([
    Promise.all([
    attempt('Web', web),
    attempt('Redis', worker, true),
    attempt('Postgres', migrations, true),
    attempt('Postgres', schedule, true),
    attempt('Postgres', postgres),
    attempt('Redis', cache),
    attempt('Storage', storage),
    attempt('Memory limit', limits),
    ]),
    readReleases(),
  ]);
  const about = [
    ['web', 'Processes', 'Web process', 'deku ps scale showcase web=2'],
    ['worker', 'Processes', 'Background worker', 'Procfile: worker: bun src/worker.ts'],
    ['release', 'Processes', 'Release command', 'Procfile: release: bun src/release.ts'],
    ['schedule', 'Processes', 'Scheduled job', "deku cron add showcase '* * * * *' 'bun src/tick.ts'"],
    ['postgres', 'Data', 'Postgres', 'deku postgres link showcase-db showcase'],
    ['redis', 'Data', 'Redis', 'deku redis link showcase-cache showcase'],
    ['storage', 'Data', 'Persistent storage', 'deku storage mount showcase /srv/showcase /data'],
    ['limits', 'Settings', 'Memory limit', 'deku ps limits showcase --memory 256m'],
  ] as const;
  const checks: Check[] = about.map(([id, group, name, command], index) => {
    const [state, result] = results[index] as Outcome;
    return { id, group, name, command, state, result };
  });
  checks.push({
    id: 'config',
    group: 'Settings',
    name: 'Config value',
    command: "deku config set showcase SHOWCASE_NOTE='Hello'",
    state: note ? 'working' : 'off',
    result: note ? `The note says “${note}”` : 'No note set.',
  });
  checks.push({
    id: 'environment',
    group: 'Settings',
    name: 'Environment',
    command: 'deku config set showcase SHOWCASE_ENVIRONMENT=staging --environment staging',
    state: environment ? 'working' : 'off',
    result: environment ? `This is the ${environment} environment.` : 'No environment name set.',
  });
  return {
    version,
    host,
    checkedAt: new Date().toISOString(),
    checks,
    releases,
  };
}

let latest: { at: number; report: Promise<Report> } | null = null;

/** The current report. Visitors within two seconds share one, so traffic does not multiply into queries. */
export function report(): Promise<Report> {
  if (!latest || Date.now() - latest.at > 2000) latest = { at: Date.now(), report: build() };
  return latest.report;
}

/** Whether the visitor came over HTTPS, which only the request knows. */
export function https(request: Request): Check {
  const secure = request.headers.get('x-forwarded-proto') === 'https';
  return {
    id: 'https',
    group: 'Traffic',
    name: 'HTTPS',
    command: 'deku domains add showcase showcase.example.com',
    state: secure ? 'working' : 'off',
    result: secure ? 'You are connected over HTTPS.' : 'You are connected over plain HTTP.',
  };
}
