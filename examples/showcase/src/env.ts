import { hostname } from 'node:os';
import { RedisClient, SQL } from 'bun';
import release from '../release.json';

/** Which release this is. `fault` breaks it on purpose: `health` fails the health check, `page` serves a broken page. */
export const version = release.version;
export const fault: string | null = release.fault;
export const host = hostname();

// Set per environment with `deku config set showcase SHOWCASE_ENVIRONMENT=staging --environment staging`.
export const environment = process.env.SHOWCASE_ENVIRONMENT || null;
export const note = process.env.SHOWCASE_NOTE || null;

// Deku sets these when a service is linked. Without them the app still runs and says what is missing.
const databaseUrl = process.env.DATABASE_URL;
const redisUrl = process.env.REDIS_URL;
export const db = databaseUrl ? new SQL(databaseUrl, { max: 4, connectionTimeout: 3 }) : null;
export const redis = redisUrl ? new RedisClient(redisUrl, { connectionTimeout: 3000 }) : null;

/** Environments of one app share its services, so each keeps its own keys. */
export const key = (name: string) => `${environment ?? 'production'}:${name}`;
export const WORKER_KEY = key('worker');
export const REPLICAS_KEY = key(`web:${version}`);
