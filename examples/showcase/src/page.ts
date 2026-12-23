import type { Check, Report, State } from './checks.ts';
import { version } from './env.ts';
import styles from './page.css' with { type: 'text' };
import script from './client.txt' with { type: 'text' };

const LABEL: Record<State, string> = {
  working: 'Working',
  waiting: 'Waiting',
  off: 'Not set up',
  unknown: 'Unknown',
  failed: 'Failed',
};

const SOURCE = 'https://github.com/frankievalentine/deku/tree/main/examples/showcase';

const escape = (text: string) => Bun.escapeHTML(text);

function shell(title: string, body: string, js = ''): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="A demo app that checks Deku's features from the inside.">
<meta name="color-scheme" content="light dark">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Ccircle cx='8' cy='8' r='6' fill='%23d9512c'/%3E%3C/svg%3E">
<title>${title}</title>
<style>${styles}</style>
</head>
<body>
${body}
${js && `<script>${js}</script>`}
</body>
</html>`;
}

function row(check: Check): string {
  return `<li class="check" data-id="${check.id}" data-state="${check.state}">
  <div class="what"><h3>${check.name}</h3><p class="state">${LABEL[check.state]}</p></div>
  <div class="found"><p class="result">${escape(check.result)}</p><code>${escape(check.command)}</code></div>
</li>`;
}

function summary(checks: Check[]): string {
  return (['failed', 'working', 'waiting', 'unknown', 'off'] as const)
    .map((state) => ({ state, n: checks.filter((check) => check.state === state).length }))
    .filter(({ n }) => n > 0)
    .map(({ state, n }) => `${n} ${LABEL[state].toLowerCase()}`)
    .join(', ');
}

function time(iso: string): string {
  const text = new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'UTC',
  }).format(new Date(iso));
  return `<time datetime="${iso}">${text} UTC</time>`;
}

export function page(report: Report): string {
  const groups = Map.groupBy(report.checks, (check) => check.group);
  const releases = report.releases
    .map((entry) => `<li><span>Version ${escape(entry.version)}${entry.returned ? ', deployed again' : ''}</span>${time(entry.at)}</li>`)
    .join('');
  return shell(
    'Deku showcase',
    `<header>
  <p class="mark"><a href="https://get-deku.vercel.app" aria-label="Deku home">deku<i></i></a></p>
  <h1>This page runs on Deku</h1>
  <p class="lede">Deku is a self-hosted platform for running apps on your own server. This demo app checks its features from the inside. Each row shows a live result and what sets it up.</p>
  <p class="now"><strong id="summary">${summary(report.checks)}</strong> <span id="freshness" role="status">Checks every 5 seconds</span> <a href="${SOURCE}">Source of this app</a></p>
</header>
<main>
${[...groups]
  .map(
    ([name, checks]) => `<section aria-labelledby="group-${name}">
<h2 id="group-${name}">${name}</h2>
<ul class="checks">${checks.map(row).join('')}</ul>
</section>`,
  )
  .join('\n')}
<section aria-labelledby="group-releases">
<h2 id="group-releases">Release command history</h2>
<p class="empty">The last 5 runs, newest first. It runs on every deploy, including rollbacks and deploys that fail later.</p>
${
  releases
    ? `<ol class="releases" id="releases">${releases}</ol>`
    : '<p class="empty">Nothing recorded yet. Link Postgres and deploy again to start a history.</p>'
}
</section>
</main>
<footer>
  <p>Version ${escape(version)}, answered by <span id="host">${escape(report.host)}</span></p>
  <p><a href="https://get-deku.vercel.app">Deku documentation</a></p>
</footer>`,
    script,
  );
}

/** What `fault: "page"` serves: it passes the health check and is still wrong, which is what a rollback is for. */
export function brokenPage(): string {
  return shell(
    'Broken release',
    `<main class="broken">
  <p class="mark">deku<i></i></p>
  <h1>Version ${escape(version)} is broken on purpose</h1>
  <p class="lede">This is a rollback demo. The release passed its health check, so it went live. The operator puts the previous one back with this command, and this page reloads when they do.</p>
  <code>deku deploy rollback showcase</code>
</main>`,
    `setInterval(async () => {
  const report = await fetch('/api/status').then((r) => r.json()).catch(() => null);
  if (report && report.version !== ${JSON.stringify(version)}) location.reload();
}, 3000);`,
  );
}
