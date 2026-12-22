import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { ArrowRight, Lock, LockOpen } from 'lucide-react';
import { useState } from 'react';
import { client } from '../api/client';
import { stepSummary } from '../components/DeployProgress';
import { LogView } from '../components/LogView';
import { ReplicaStepper, ScalingChanges, useScaling } from '../components/Scaling';
import { Button, Cli, DeployState, Dot, Empty, Field, Input, Section } from '../components/ui';
import { useAction, useDeployActions } from '../lib/actions';
import {
  absolute,
  bytes,
  deployDuration,
  inEnvironment,
  relative,
  shortSha,
  useNow,
} from '../lib/format';
import { q, useLogStream } from '../lib/queries';
import type { ContainerUsage, ProcessRecord } from '../lib/types';

const TRIGGER: Record<string, string> = {
  cli: 'from the CLI',
  git: 'from git push',
  token: 'by a deploy token',
  dashboard: 'from the dashboard',
  api: 'through the API',
};

const FAILED_AT: Record<string, string> = {
  build: 'at build',
  release: 'at release',
  health_check: 'at its health check',
  live: 'switching traffic',
};

export function AppOverview() {
  const { app } = useParams({ from: '/apps/$app' });
  const detail = useQuery(q.app(app));
  const deployments = useQuery(q.deployments(app));
  const logs = useQuery(q.logs(app));
  useLogStream(app);
  const services = useQuery(q.services());
  const now = useNow();
  const check = useAction(() => client.runHealthCheck(app));

  const list = inEnvironment(deployments.data ?? []);
  const current = list.find((deployment) => deployment.status === 'live');

  if (deployments.isSuccess && list.length === 0) return <FirstDeploy app={app} />;

  const failed = list[0]?.status === 'failed' ? list[0] : null;

  return (
    <div
      className={`grid gap-x-8 gap-y-8 xl:grid-cols-[minmax(0,1fr)_340px] ${
        failed ? 'xl:grid-rows-[auto_auto_1fr]' : 'xl:grid-rows-[auto_1fr]'
      }`}
    >
      {failed ? (
        <Link
          to="/apps/$app/deploys/$deployId"
          params={{ app, deployId: failed.id }}
          className="rounded-ui group flex flex-wrap items-center gap-x-3 gap-y-0.5 border border-bad/35 bg-surface px-3.5 py-2.5 hover:bg-sunk xl:col-span-2"
        >
          <Dot tone="bad" />
          <span className="min-w-0 flex-1">
            <span className="font-medium">
              Deploy <span className="font-mono">{shortSha(failed.id)}</span> failed
              {failed.failed_step ? ` ${FAILED_AT[failed.failed_step]}` : ''}.
            </span>{' '}
            <span className="text-ink-2">
              {current ? (
                <>
                  <span className="font-mono">{shortSha(current.id)}</span> is still serving.
                </>
              ) : (
                'Nothing is serving yet.'
              )}
            </span>
          </span>
          <span className="hidden text-[12.5px] text-ink-3 group-hover:text-ink sm:inline">
            See why
          </span>
          <ArrowRight aria-hidden="true" className="size-3.5 shrink-0 text-ink-3" />
        </Link>
      ) : null}
      <div className="flex min-w-0 flex-col gap-8">
        <Section
          title="Current release"
          actions={
            current ? (
              <Link
                to="/apps/$app/deploys/$deployId"
                params={{ app, deployId: current.id }}
                className="inline-flex min-h-[24px] items-center text-[12.5px] text-ink-3 hover:text-ink"
              >
                Deploy details
              </Link>
            ) : null
          }
        >
          {current ? (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-3 pt-1 sm:grid-cols-4">
              <Fact label="Release">
                <span className="font-mono">{shortSha(current.id)}</span>
              </Fact>
              <Fact label="Built with">{current.builder}</Fact>
              <Fact label="Went live">
                <span title={absolute(current.finished_at ?? current.created_at)}>
                  {relative(current.finished_at ?? current.created_at, now)}
                </span>
              </Fact>
              <Fact label="Took">{deployDuration(current)}</Fact>
              <div className="col-span-full text-[12.5px] text-ink-3">
                Deployed{current.trigger ? ` ${TRIGGER[current.trigger]}` : ''} as{' '}
                <span className="font-mono break-all text-ink-2">{current.image_tag}</span>
                {stepSummary(current) ? (
                  <span className="mt-0.5 block">{stepSummary(current)}</span>
                ) : null}
              </div>
            </dl>
          ) : (
            <p className="text-ink-2">No release is live.</p>
          )}
        </Section>

        <Section
          title="Processes"
          actions={
            <>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => check.mutate(undefined)}
                disabled={check.isPending}
              >
                {check.isPending ? 'Checking…' : 'Run health check'}
              </Button>
              <Link
                to="/apps/$app/settings"
                params={{ app }}
                hash="processes"
                className="inline-flex min-h-[24px] items-center text-[12.5px] text-ink-3 hover:text-ink"
              >
                Limits
              </Link>
            </>
          }
        >
          <ProcessList
            key={app}
            app={app}
            processes={detail.data?.processes ?? []}
            release={current?.id}
          />
          {check.data ? (
            <ul className="rounded-ui mt-2 flex flex-col gap-1 bg-sunk px-3 py-2 font-mono text-[12px]">
              {check.data.map((result) => (
                <li key={result.container} className="flex items-center gap-2">
                  <Dot tone={result.status === 'pass' ? 'ok' : 'bad'} />
                  <span className="shrink-0">{result.container}</span>
                  <span className="min-w-0 flex-1 break-words text-ink-2">{result.detail}</span>
                  {result.latency_ms !== null ? (
                    <span className="shrink-0 text-ink-3">{result.latency_ms}ms</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
        </Section>
      </div>

      {/* In the source between the two halves of the main column, which is where phones show it. */}
      <aside className="flex min-w-0 flex-col gap-8 xl:col-start-2 xl:row-span-2">
        <Section
          title="Domains"
          meta={detail.data?.domains.length}
          actions={
            <Link
              to="/apps/$app/settings"
              params={{ app }}
              hash="domains"
              className="inline-flex min-h-[24px] items-center text-[12.5px] text-ink-3 hover:text-ink"
            >
              Manage
            </Link>
          }
        >
          {detail.data && detail.data.domains.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {detail.data.domains.map((domain) => (
                <li key={domain.hostname} className="flex items-center gap-2 text-[13px]">
                  {domain.tls === 'active' ? (
                    <Lock className="size-3.5 shrink-0 text-ok" aria-label="HTTPS" />
                  ) : (
                    <LockOpen className="size-3.5 shrink-0 text-warn" aria-label="HTTP only" />
                  )}
                  <a
                    href={`${domain.tls === 'active' ? 'https' : 'http'}://${domain.hostname}`}
                    target="_blank"
                    rel="noreferrer"
                    className="min-h-[24px] min-w-0 flex-1 content-center break-all hover:underline"
                  >
                    {domain.hostname}
                  </a>
                  <span
                    className={`shrink-0 text-[12px] ${domain.tls === 'active' ? 'text-ink-3' : 'text-warn-ink'}`}
                  >
                    {domain.state === 'active' || domain.state === 'manual'
                      ? 'HTTPS'
                      : domain.state === 'issuing'
                        ? 'Requesting certificate'
                        : domain.state === 'checking'
                          ? 'Waiting for DNS'
                          : domain.state === 'failed'
                            ? 'Certificate paused'
                            : 'HTTP only'}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Cli command={`deku domains add ${app} <hostname>`} />
          )}
        </Section>

        <Section title="Linked services" meta={detail.data?.linked_services.length}>
          {detail.data && detail.data.linked_services.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {detail.data.linked_services.map((name) => {
                const service = services.data?.find((entry) => entry.name === name);
                return (
                  <li key={name} className="flex items-center gap-2 text-[13px]">
                    <Dot tone={service?.status === 'running' ? 'ok' : 'idle'} />
                    <Link
                      to="/services"
                      className="inline-flex min-h-[24px] min-w-0 items-center font-mono hover:underline"
                    >
                      {name}
                    </Link>
                    <span className="ml-auto text-[12px] text-ink-3">{service?.kind ?? ''}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Cli command={`deku postgres link <service> ${app}`} />
          )}
        </Section>

        <Section
          title="Recent deploys"
          actions={
            <Link
              to="/apps/$app/deploys"
              params={{ app }}
              className="inline-flex min-h-[24px] items-center text-[12.5px] text-ink-3 hover:text-ink"
            >
              All
            </Link>
          }
        >
          <ul className="flex flex-col">
            {list.slice(0, 5).map((deployment) => (
              <li key={deployment.id}>
                <Link
                  to="/apps/$app/deploys/$deployId"
                  params={{ app, deployId: deployment.id }}
                  className="-mx-2 flex items-center gap-3 rounded-ui px-2 py-1.5 text-[13px] hover:bg-sunk"
                >
                  <span className="w-[62px] font-mono text-[12px] text-ink-2">
                    {shortSha(deployment.id)}
                  </span>
                  <DeployState status={deployment.status} current={deployment.id === current?.id} />
                  <span className="ml-auto text-[12px] text-ink-3">
                    {relative(deployment.created_at, now)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      </aside>

      <div className="flex min-w-0 flex-col gap-8 xl:col-start-1">
        <RunCommand app={app} />

        <Section
          title="Recent output"
          meta="live"
          actions={
            <Link
              to="/apps/$app/logs"
              params={{ app }}
              search={{}}
              className="inline-flex min-h-[24px] items-center text-[12.5px] text-ink-3 hover:text-ink"
            >
              Open logs
            </Link>
          }
        >
          <LogView lines={(logs.data ?? []).slice(-60)} height="h-[260px]" />
        </Section>
      </div>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12px] text-ink-3">{label}</dt>
      <dd className="mt-0.5 truncate text-[14px] text-ink">{children}</dd>
    </div>
  );
}

/** What a process uses now against what it may use, over all of its replicas. */
function usageText(process: ProcessRecord, usage: ContainerUsage[]): string {
  const memoryLimit = process.memory_limit ? `${process.memory_limit} limit` : 'no memory limit';
  const cpuLimit = process.cpu_limit ? `${process.cpu_limit} CPU limit` : null;
  if (usage.length === 0) return [memoryLimit, cpuLimit].filter(Boolean).join(' · ');
  const memory = usage.reduce((sum, entry) => sum + entry.memory_bytes, 0);
  const cpu = usage.reduce((sum, entry) => sum + entry.cpu_percent, 0);
  const each = usage.length > 1 ? ' each' : '';
  return [
    `${bytes(memory)}${process.memory_limit ? `, ${memoryLimit}${each}` : ''}`,
    `${cpu < 10 ? cpu.toFixed(1) : Math.round(cpu)}% CPU${cpuLimit ? `, ${process.cpu_limit} limit${each}` : ''}`,
  ].join(' · ');
}

function ProcessList({
  app,
  processes,
  release,
}: {
  app: string;
  processes: ProcessRecord[];
  release: string | undefined;
}) {
  const scaling = useScaling(app, processes);
  const stats = useQuery(q.stats(app));
  return (
    <>
      <ul className="flex flex-col">
        {processes.map((process) => (
          <li
            key={process.process_type}
            className="flex items-center gap-x-4 border-b border-line py-2.5 last:border-b-0"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="min-w-[56px] font-mono text-[13px] font-medium break-all sm:min-w-[94px]">
                  {process.process_type}
                </span>
                <Replicas process={process} />
              </div>
              <span className="font-mono text-[12px] text-ink-3">
                {usageText(
                  process,
                  (stats.data ?? []).filter(
                    (usage) =>
                      usage.deployment_id === release && usage.process_type === process.process_type
                  )
                )}
              </span>
            </div>
            <ReplicaStepper process={process} scaling={scaling} />
          </li>
        ))}
      </ul>
      <ScalingChanges scaling={scaling} />
    </>
  );
}

function Replicas({ process }: { process: ProcessRecord }) {
  if (process.replicas === 0) {
    return <span className="text-[12.5px] text-ink-3">None running</span>;
  }
  const squares = Array.from({ length: process.replicas }, (_, index) => index + 1);
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span aria-hidden="true" className="flex flex-wrap items-center gap-1.5">
        {squares.map((replica) => (
          <span
            key={replica}
            className={`size-3 rounded-[2px] ${replica <= process.healthy ? 'bg-ok' : 'bg-warn/40'}`}
          />
        ))}
      </span>
      <span className="tabular font-mono text-[12px] text-ink-2">
        {process.healthy}/{process.replicas} {process.healthy < process.replicas ? 'up' : 'running'}
      </span>
    </span>
  );
}

function FirstDeploy({ app }: { app: string }) {
  const [image, setImage] = useState('');
  const { deploy } = useDeployActions(app);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Section title="Deploy from a source directory">
        <p className="mb-3 max-w-prose text-ink-2">
          Deku builds with your Dockerfile, or with Railpack when there is none. Run this from the
          project directory:
        </p>
        <Cli command={`deku deploy run ${app} --path .`} />
        <p className="mt-4 mb-3 max-w-prose text-ink-2">
          Or add a git remote, then <span className="font-mono">git push deku main</span>:
        </p>
        <Cli command={`deku git remote add ${app} --host <server>`} />
      </Section>
      <Section title="Deploy an image">
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (image.trim()) deploy.mutate(image.trim());
          }}
        >
          <Field label="Image reference" hint="Any registry the server can pull from.">
            <Input
              mono
              value={image}
              onChange={(event) => setImage(event.target.value)}
              placeholder="ghcr.io/acme/web:1.4.2"
            />
          </Field>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant="primary" disabled={!image.trim() || deploy.isPending}>
              Deploy image
            </Button>
            <Cli command={`deku deploy run ${app} --image ${image.trim() || '<ref>'}`} />
          </div>
        </form>
      </Section>
      <div className="lg:col-span-2">
        <Empty title="Nothing is running yet">
          The first successful deploy gets {app}'s default domain and a certificate when a global
          domain is configured.
        </Empty>
      </div>
    </div>
  );
}

/** Run a one-off command: in a fresh container by default, or inside a running one to inspect it. */
function RunCommand({ app }: { app: string }) {
  const [command, setCommand] = useState('');
  const [mode, setMode] = useState<'fresh' | 'live'>('fresh');
  const [history, setHistory] = useState<
    Array<{ command: string; mode: string; output: string[]; exit: number }>
  >([]);
  const run = useAction(({ cmd, where }: { cmd: string; where: 'fresh' | 'live' }) =>
    client.runCommand(app, cmd, where)
  );

  return (
    <Section
      title="Run a command"
      actions={
        <Cli
          command={`deku ${mode === 'fresh' ? 'run' : 'exec'} ${app} ${command.trim() || '<command>'}`}
        />
      }
    >
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const cmd = command.trim();
          if (!cmd) return;
          run.mutate(
            { cmd, where: mode },
            {
              onSuccess: (result) => {
                setHistory((items) =>
                  [
                    { command: cmd, mode, output: result.output, exit: result.exit_code },
                    ...items,
                  ].slice(0, 5)
                );
                setCommand('');
              },
            }
          );
        }}
      >
        <fieldset className="rounded-ui flex h-8 items-center border border-line-2 bg-surface p-0.5 pointer-coarse:h-10">
          <legend className="sr-only">Where to run it</legend>
          {(
            [
              ['fresh', 'Fresh container'],
              ['live', 'Running container'],
            ] as const
          ).map(([value, label]) => (
            <label
              key={value}
              className={`rounded-ui flex h-full cursor-pointer items-center px-2.5 text-[12.5px] has-focus-visible:outline-2 has-focus-visible:outline-accent ${
                mode === value ? 'bg-sunk text-ink' : 'text-ink-3 hover:text-ink'
              }`}
            >
              <input
                type="radio"
                name="run-mode"
                checked={mode === value}
                onChange={() => setMode(value)}
                className="sr-only"
              />
              {label}
            </label>
          ))}
        </fieldset>
        <Input
          mono
          aria-label="Command"
          value={command}
          onChange={(event) => setCommand(event.target.value)}
          placeholder="bun run db:seed"
          className="flex-1 basis-[180px]"
        />
        <Button type="submit" disabled={!command.trim() || run.isPending}>
          {run.isPending ? 'Running…' : 'Run'}
        </Button>
      </form>
      <p className="mt-2 text-[12.5px] text-ink-3">
        {mode === 'fresh'
          ? 'A fresh container gets the app config and storage, and is removed when the command exits.'
          : 'Changes made inside the running container are lost on the next deploy. Use it to inspect.'}
      </p>
      {history.length > 0 ? (
        <div className="rounded-ui mt-3 max-h-[260px] overflow-auto bg-term px-3.5 py-2.5 font-mono text-[12px] leading-[1.65] text-term-ink">
          {history.map((entry, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a run history has no stable identity
            <div key={index} className="mb-2 last:mb-0">
              <div className="text-term-ink/65">
                $ {entry.command}{' '}
                <span className="text-term-ink/60">
                  ({entry.mode === 'fresh' ? 'fresh' : 'running'}, exit {entry.exit})
                </span>
              </div>
              {entry.output.map((line, lineIndex) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: output lines are positional
                <div key={lineIndex} className="break-words whitespace-pre-wrap">
                  {line}
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : null}
    </Section>
  );
}
