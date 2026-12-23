import { announceReplica, https, recordStart, report } from './checks.ts';
import { fault, version } from './env.ts';
import { brokenPage, page } from './page.ts';

const html = (body: string, status = 200) =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });

async function full(request: Request) {
  const base = await report();
  return { ...base, checks: [...base.checks, https(request)] };
}

const server = Bun.serve({
  port: Number(process.env.PORT || 3000),
  routes: {
    '/': async (request) => (fault === 'page' ? html(brokenPage()) : html(page(await full(request)))),
    '/health': () =>
      fault === 'health'
        ? Response.json({ status: 'broken on purpose' }, { status: 500 })
        : Response.json({ status: 'ok' }),
    '/api/status': async (request) =>
      Response.json(await full(request), { headers: { 'cache-control': 'no-store' } }),
  },
  fetch: () => new Response('Not found', { status: 404 }),
});

await recordStart();
const announce = () => announceReplica().catch((error) => console.error('Could not reach Redis:', error));
await announce();
setInterval(announce, 5000);

// Finish the requests in flight before Deku replaces this release.
process.on('SIGTERM', async () => {
  await server.stop();
  process.exit(0);
});

console.log(`Release ${version} listening on ${server.port}`);
