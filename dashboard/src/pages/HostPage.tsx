import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Check, Lock, LockOpen } from 'lucide-react';
import { useState } from 'react';
import { client } from '../api/client';
import {
  Button,
  CHECK_TONE,
  Cli,
  ConfirmButton,
  Dot,
  Field,
  Input,
  LoadError,
  Row,
  Section,
  useTitle,
} from '../components/ui';
import { useAction } from '../lib/actions';
import { absolute, relative, useNow } from '../lib/format';
import { q } from '../lib/queries';
import type { DoctorCheck } from '../lib/types';

const SEVERITY: Record<DoctorCheck['status'], number> = { fail: 0, warn: 1, pass: 2 };

export function HostPage() {
  useTitle('Host');
  const checks = useQuery(q.checks());
  const host = useQuery(q.host());
  const events = useQuery(q.events());
  const now = useNow();
  const [showPassing, setShowPassing] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const sorted = (checks.data ?? [])
    .slice()
    .sort((a, b) => SEVERITY[a.status] - SEVERITY[b.status]);
  const issues = sorted.filter((check) => check.status !== 'pass');
  const passing = sorted.filter((check) => check.status === 'pass');
  const h = host.data;

  return (
    <div className="mx-auto max-w-[1280px]">
      <header className="mb-6 flex flex-wrap items-end gap-x-6 gap-y-3">
        <div>
          <h1 className="font-display text-[26px] leading-tight">{h?.hostname ?? 'Host'}</h1>
          <p className="mt-0.5 text-ink-2">
            {h ? (
              <>
                Deku {h.version}
                {h.update_available && h.latest_version ? (
                  <>
                    {' · '}
                    <Link
                      to="/settings"
                      hash="version"
                      className="text-accent-ink underline underline-offset-[3px]"
                    >
                      Update to {h.latest_version}
                    </Link>
                  </>
                ) : null}
              </>
            ) : (
              'Loading'
            )}
          </p>
        </div>
        <Cli className="sm:ml-auto" command="deku doctor" />
      </header>

      <div className="grid gap-x-10 gap-y-10 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-w-0 flex-col gap-10">
          <Section
            title="Checks"
            meta={
              !checks.isSuccess
                ? undefined
                : issues.length === 0
                  ? 'all passing'
                  : `${issues.length} ${issues.length === 1 ? 'needs' : 'need'} attention · ${passing.length} passing`
            }
          >
            {checks.isError ? (
              <LoadError what="the checks" onRetry={() => void checks.refetch()} />
            ) : checks.isPending ? (
              <p className="py-2 text-ink-2">Running the checks</p>
            ) : issues.length === 0 ? (
              <p className="flex items-center gap-2 py-2 text-ink-2">
                <Check className="size-4 text-ok" /> Every check passes.
              </p>
            ) : (
              <ul className="flex flex-col gap-3 pt-1">
                {issues.map((check) => (
                  <li key={check.id} className="rounded-ui border border-line bg-surface p-3.5">
                    <div className="flex items-center gap-2.5">
                      <Dot tone={CHECK_TONE[check.status]} />
                      <h3 className="font-medium">{check.name}</h3>
                      <span
                        className={`ml-auto font-mono text-[12px] uppercase ${check.status === 'fail' ? 'text-bad' : 'text-warn-ink'}`}
                      >
                        {check.status === 'fail' ? 'failing' : 'warning'}
                      </span>
                    </div>
                    <p className="mt-1.5 pl-[17px] text-ink-2">{check.detail}</p>
                    {check.fix ? <p className="mt-1 pl-[17px] text-ink">{check.fix}</p> : null}
                    {check.command ? (
                      <Cli className="mt-2.5 sm:ml-[17px]" command={check.command} />
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
            {passing.length > 0 ? (
              <button
                type="button"
                onClick={() => setShowPassing((value) => !value)}
                aria-expanded={showPassing}
                className="mt-3 inline-flex min-h-[24px] items-center text-[12.5px] text-ink-3 hover:text-ink"
              >
                {showPassing ? 'Hide' : 'Show'} {passing.length} passing checks
              </button>
            ) : null}
            {showPassing ? (
              <ul className="mt-2 border-t border-line">
                {passing.map((check) => (
                  <li
                    key={check.id}
                    className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-2.5 border-b border-line py-2 text-[13px] sm:grid-cols-[auto_180px_minmax(0,1fr)]"
                  >
                    <Dot tone="ok" />
                    <span>{check.name}</span>
                    <span className="min-w-0 break-words text-ink-3 max-sm:col-start-2">
                      {check.detail}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </Section>

          <Routing />

          <Section title="Activity">
            <ul className="flex flex-col">
              {(events.data ?? []).slice(0, showAll ? undefined : 12).map((event) => (
                <li
                  key={event.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 border-b border-line py-2 text-[13px] last:border-b-0"
                >
                  <span className="min-w-0 break-words">
                    {event.app ? (
                      <Link
                        to="/apps/$app"
                        params={{ app: event.app }}
                        className="inline-flex min-h-[24px] items-center font-mono font-medium hover:underline"
                      >
                        {event.app}
                      </Link>
                    ) : null}
                    {event.app ? ' ' : null}
                    <span className="text-ink-2">{event.message}</span>
                  </span>
                  <span
                    className="text-[12px] whitespace-nowrap text-ink-3"
                    title={`${absolute(event.created_at)}, ${event.kind}`}
                  >
                    {relative(event.created_at, now)}
                  </span>
                </li>
              ))}
              {events.isSuccess && events.data.length === 0 ? (
                <li className="py-2 text-ink-2">Deploys and changes will be listed here.</li>
              ) : null}
            </ul>
            {(events.data?.length ?? 0) > 12 ? (
              <button
                type="button"
                onClick={() => setShowAll((value) => !value)}
                aria-expanded={showAll}
                className="mt-2 inline-flex min-h-[24px] items-center text-[12.5px] text-ink-3 hover:text-ink"
              >
                {showAll ? 'Show less' : `Show all ${events.data?.length}`}
              </button>
            ) : null}
          </Section>
        </div>

        <aside className="flex min-w-0 flex-col gap-10">
          <Section title="At a glance">
            {h ? (
              <dl className="grid grid-cols-2 gap-x-6 gap-y-4 pt-1">
                {(
                  [
                    ['Apps', h.counts.apps],
                    ['Running', h.counts.deployed],
                    ['Containers', h.counts.containers],
                    ['Services', h.counts.services],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-[12px] text-ink-3">{label}</dt>
                    <dd className="font-display tabular text-[22px] leading-tight">{value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </Section>

          <ProxyStatusSection />
          <Networks />
        </aside>
      </div>
    </div>
  );
}

function Routing() {
  const routes = useQuery(q.routes());
  const list = routes.data ?? [];
  return (
    <Section
      title="Routing"
      meta={
        routes.isSuccess
          ? list.length === 1
            ? '1 hostname'
            : `${list.length} hostnames`
          : undefined
      }
      actions={<Cli command="deku checks routing" />}
    >
      <table className="w-full text-left text-[13px] max-sm:block">
        <thead className="max-sm:sr-only">
          <tr className="font-mono text-[11px] tracking-[0.08em] text-ink-3 uppercase">
            <th className="py-2 pr-4 font-normal">Hostname</th>
            <th className="py-2 pr-4 font-normal">App</th>
            <th className="py-2 pr-4 font-normal">Upstreams</th>
          </tr>
        </thead>
        <tbody className="max-sm:block">
          {list.map((route) => (
            <tr
              key={route.hostname}
              className="border-t border-line align-top max-sm:block max-sm:py-2 max-sm:first:border-t-0"
            >
              <td className="py-2 pr-4 max-sm:block max-sm:py-0.5">
                <span className="flex items-center gap-2">
                  {route.tls === 'active' ? (
                    <Lock className="size-3.5 shrink-0 text-ok" aria-label="HTTPS" />
                  ) : (
                    <LockOpen className="size-3.5 shrink-0 text-ink-3" aria-label="HTTP only" />
                  )}
                  <span className="min-w-0 break-all">{route.hostname}</span>
                </span>
              </td>
              <td className="py-2 pr-4 max-sm:block max-sm:py-0.5">
                <Link
                  to="/apps/$app"
                  params={{ app: route.app }}
                  className="inline-flex min-h-[24px] items-center font-mono hover:underline"
                >
                  {route.app}
                </Link>
                {route.environment !== 'production' ? (
                  <span className="ml-1.5 text-[12px] text-ink-3">{route.environment}</span>
                ) : null}
              </td>
              <td className="py-2 pr-4 break-words max-sm:block max-sm:py-0.5 font-mono text-[12px] text-ink-2">
                {route.upstreams.length === 0 ? (
                  <span className="text-warn-ink">none running</span>
                ) : (
                  route.upstreams.join(', ')
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}

function ProxyStatusSection() {
  const proxy = useQuery(q.proxy());
  const p = proxy.data;
  return (
    <Section title="Proxy" actions={<Cli command="deku checks routing" />}>
      {p ? (
        <div className="flex flex-col gap-2 text-[13px]">
          <span className="inline-flex items-center gap-2">
            <Dot tone={p.valid ? 'ok' : 'bad'} />
            {p.valid ? 'Angie configuration is valid' : 'Angie configuration has errors'}
          </span>
          {p.error ? (
            <pre className="rounded-ui overflow-x-auto bg-sunk px-3 py-2 font-mono text-[12px] whitespace-pre-wrap text-bad">
              {p.error}
            </pre>
          ) : null}
        </div>
      ) : null}
    </Section>
  );
}

function Networks() {
  const networks = useQuery(q.networks());
  const [name, setName] = useState('');
  const create = useAction((value: string) => client.createNetwork(value), 'Network created');
  const remove = useAction((value: string) => client.removeNetwork(value), 'Network removed');
  return (
    <Section title="Docker networks" meta={networks.data?.length ?? 0}>
      <ul>
        {(networks.data ?? []).map((network) => (
          <Row
            key={network.name}
            actions={
              <ConfirmButton
                label="Remove"
                confirmLabel="Detach every app and remove"
                onConfirm={() => remove.mutate(network.name)}
              />
            }
          >
            <span className="block font-mono text-[12.5px]">{network.name}</span>
          </Row>
        ))}
        {networks.data?.length === 0 ? (
          <li className="py-1 text-[13px] text-ink-2">
            None besides the private deku network every app and service is on.
          </li>
        ) : null}
      </ul>
      <form
        className="mt-3 flex items-start gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          create.mutate(name.trim(), { onSuccess: () => setName('') });
        }}
      >
        <Field label="New network" className="min-w-0 flex-1">
          <Input
            mono
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="payments-net"
          />
        </Field>
        <Button type="submit" className="beside-field" disabled={!name.trim() || create.isPending}>
          Create
        </Button>
      </form>
    </Section>
  );
}
