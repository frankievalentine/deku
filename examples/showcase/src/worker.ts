// The `worker:` process. It has no port; it proves it is alive by writing to Redis.
import { host, redis, version, WORKER_KEY } from './env.ts';

let stopping = false;
process.on('SIGTERM', () => {
  stopping = true;
});

if (!redis) console.log('No Redis linked, so the worker has nowhere to report.');
while (!stopping) {
  try {
    await redis?.set(WORKER_KEY, JSON.stringify({ host, version, at: Date.now() }));
  } catch (error) {
    console.error('Could not reach Redis:', error);
  }
  await Bun.sleep(1000);
}
console.log('Worker stopped.');
process.exit(0);
