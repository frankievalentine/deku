import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useParams } from '@tanstack/react-router';
import { ArrowRight, Lock, LockOpen } from 'lucide-react';
import { useEffect, useState } from 'react';
import { client } from '../api/client';
import { ReplicaStepper, ScalingChanges, useScaling } from '../components/Scaling';
import { SecretOnce } from '../components/SecretOnce';
import {
  AddForm,
  Panel,
  PanelActions,
  PanelItem,
  PanelList,
  SettingRow,
  SettingsLayout,
  SettingsSection,
} from '../components/Settings';
import {
  Button,
  ConfirmButton,
  DestroyForm,
  Dot,
  Field,
  Input,
  type SectionGroup,
  Select,
  type Tone,
} from '../components/ui';
import { useAction } from '../lib/actions';
import { absolute, relative, useNow } from '../lib/format';
import { q } from '../lib/queries';
import type {
  AppDetail,
  AuthConfig,
  CronEntry,
  Domain,
  ProcessRecord,
  Redirect,
} from '../lib/types';

const GROUPS: SectionGroup[] = [
  {
    label: 'Traffic',
    items: [
      ['domains', 'Domains and HTTPS'],
      ['ports', 'Ports'],
      ['access', 'Access'],
      ['redirects', 'Redirects'],
      ['maintenance', 'Maintenance'],
    ],
  },
  {
    label: 'Runtime',
    items: [
      ['processes', 'Processes'],
      ['cron', 'Scheduled jobs'],
      ['environments', 'Environments'],
      ['storage', 'Storage'],
      ['networks', 'Networks'],
    ],
  },
  {
    label: 'Manage',
    items: [
      ['tokens', 'Deploy tokens'],
      ['danger', 'Danger zone'],
    ],
  },
];

/** One group of sections at a time. The address names a section, and that picks its group. */
export function AppSettings() {
  const { app } = useParams({ from: '/apps/$app' });
  const hash = useLocation({ select: (location) => location.hash });
  const detail = useQuery(q.app(app));
  const data = detail.data;
  const loaded = Boolean(data);

  // The section exists only once the app has loaded and its group is showing.
  useEffect(() => {
    if (loaded && hash) document.getElementById(hash)?.scrollIntoView();
  }, [loaded, hash]);

  if (!data) return <div className="h-40" />;

  const group = GROUPS.find(({ items }) => items.some(([id]) => id === hash)) ?? GROUPS[0];

  return (
    <SettingsLayout items={group.items} groups={GROUPS}>
      {group.label === 'Traffic' ? (
        <>
          <Domains app={app} data={data} />
          <Ports app={app} data={data} />
          <Access app={app} data={data} />
          <Redirects app={app} data={data} />
          <Maintenance app={app} data={data} />
        </>
      ) : group.label === 'Runtime' ? (
        <>
          <Processes key={app} app={app} data={data} />
          <ScheduledJobs app={app} data={data} />
          <Environments app={app} data={data} />
          <Storage app={app} data={data} />
          <Networks app={app} data={data} />
        </>
      ) : (
        <>
          <DeployTokens app={app} data={data} />
          <DangerZone app={app} />
        </>
      )}
    </SettingsLayout>
  );
}

interface Props {
  app: string;
  data: AppDetail;
}

/** How a domain is served right now, and why it is waiting if it is. */
function domainStatus(
  domain: Domain,
  installed: AppDetail['certificate'],
  now: number
): { tone: Tone; text: string } {
  switch (domain.state) {
    case 'active': {
      const days = domain.expires_at
        ? Math.round((new Date(domain.expires_at).getTime() - now) / 86_400_000)
        : null;
      return {
        tone: 'ok',
        text:
          days === null
            ? 'HTTPS, renews automatically'
            : `HTTPS, renews automatically (${days} days left)`,
      };
    }
    case 'manual': {
      // Deku serves an installed certificate but never renews it, so its expiry
      // is the thing to watch.
      if (!installed.present) {
        return { tone: 'bad', text: 'Set to an installed certificate, but none is installed' };
      }
      if (!installed.expires_at) {
        return { tone: 'ok', text: 'HTTPS with your installed certificate' };
      }
      const days = Math.floor((new Date(installed.expires_at).getTime() - now) / 86_400_000);
      if (days < 0) return { tone: 'bad', text: 'Your installed certificate has expired' };
      return {
        tone: days < 14 ? 'warn' : 'ok',
        text: `HTTPS with your installed certificate (${days} ${days === 1 ? 'day' : 'days'} left, renew it yourself)`,
      };
    }
    case 'issuing':
      return { tone: 'busy', text: 'Requesting a certificate' };
    case 'checking':
      return { tone: 'warn', text: domain.details ?? 'Checking that it reaches this server' };
    case 'failed':
      return { tone: 'bad', text: `Requests paused. ${domain.details ?? ''}`.trim() };
    case 'off':
      return { tone: 'idle', text: 'HTTP only' };
    default:
      return { tone: 'warn', text: 'HTTP. Automatic certificates are off for this host.' };
  }
}

function Domains({ app, data }: Props) {
  const now = useNow();
  const [hostname, setHostname] = useState('');
  const add = useAction(
    (host: string) => client.addDomain(app, host),
    'Domain added. Checking that it reaches this server.'
  );
  const remove = useAction((host: string) => client.removeDomain(app, host), 'Domain removed');
  const mode = useAction(
    ({ host, value }: { host: string; value: Domain['mode'] }) =>
      client.setDomainMode(app, host, value),
    (_, { host, value }) =>
      `${host}: ${value === 'auto' ? 'automatic certificate' : value === 'manual' ? 'installed certificate' : 'HTTP only'}`
  );
  const retry = useAction((host: string) => client.retryDomain(app, host), 'Checking again');
  const manualInUse = data.domains.some((domain) => domain.mode === 'manual');

  return (
    <SettingsSection
      id="domains"
      title="Domains and HTTPS"
      description="Point a domain's DNS at this server and Deku requests its certificate and keeps it renewed."
    >
      <Panel
        commands={[
          `deku domains add ${app} ${hostname.trim() || '<hostname>'}`,
          `deku domains tls ${app} <domain> auto|manual|off`,
        ]}
      >
        <PanelList empty="No domains yet. Add the hostname your users will visit.">
          {data.domains.map((domain) => {
            const status = domainStatus(domain, data.certificate, now);
            return (
              <PanelItem
                key={domain.hostname}
                actions={
                  <>
                    {domain.state === 'failed' || domain.state === 'checking' ? (
                      <Button
                        size="sm"
                        onClick={() => retry.mutate(domain.hostname)}
                        disabled={retry.isPending}
                      >
                        Retry now
                      </Button>
                    ) : null}
                    <Select
                      aria-label={`How ${domain.hostname} gets its certificate`}
                      value={domain.mode}
                      onChange={(event) =>
                        mode.mutate({
                          host: domain.hostname,
                          value: event.target.value as Domain['mode'],
                        })
                      }
                      className="h-7 text-[12.5px]"
                    >
                      <option value="auto">Automatic</option>
                      <option value="manual">Installed</option>
                      <option value="off">HTTP only</option>
                    </Select>
                    <ConfirmButton
                      label="Remove"
                      confirmLabel="Stop serving this domain"
                      onConfirm={() => remove.mutate(domain.hostname)}
                    />
                  </>
                }
              >
                <span className="flex items-center gap-2">
                  {domain.tls === 'active' ? (
                    <Lock className="size-3.5 shrink-0 text-ok" aria-label="HTTPS" />
                  ) : (
                    <LockOpen className="size-3.5 shrink-0 text-ink-3" aria-label="HTTP" />
                  )}
                  <span className="min-w-0 text-[13px] font-medium break-all">
                    {domain.hostname}
                  </span>
                </span>
                <span className="mt-0.5 flex items-start gap-1.5 pl-[22px] text-[12.5px] text-ink-2">
                  <Dot tone={status.tone} pulse={domain.state === 'issuing'} className="mt-[5px]" />
                  <span>{status.text}</span>
                </span>
              </PanelItem>
            );
          })}
        </PanelList>
        {data.domains.some((domain) => domain.state === 'pending') ? (
          <p className="px-4 py-3 text-[12.5px] text-ink-2">
            <Link
              to="/settings"
              hash="certificates"
              className="text-ink underline underline-offset-[3px]"
            >
              Turn on automatic certificates
            </Link>{' '}
            to serve these domains over HTTPS.
          </p>
        ) : null}
        {manualInUse ? (
          <p className="px-4 py-3 text-[12.5px] text-ink-2">
            Installed certificates are read from{' '}
            <span className="font-mono break-all text-ink">
              {data.certificate.path.replace(/\.crt$/, '.{crt,key}')}
            </span>
            . Deku serves them but does not renew them.
          </p>
        ) : null}
        <AddForm
          label="Add domain"
          submit="Add domain"
          ready={Boolean(hostname.trim())}
          pending={add.isPending}
          onSubmit={(done) =>
            add.mutate(hostname, {
              onSuccess: () => {
                setHostname('');
                done();
              },
            })
          }
        >
          <Field label="Hostname" hint="Point its DNS record at this server first.">
            <Input
              mono
              value={hostname}
              onChange={(e) => setHostname(e.target.value)}
              placeholder="shop.example.com"
            />
          </Field>
        </AddForm>
      </Panel>
    </SettingsSection>
  );
}

function Ports({ app, data }: Props) {
  const [hostPort, setHostPort] = useState('80');
  const [containerPort, setContainerPort] = useState('3000');
  const add = useAction(
    () => client.addPort(app, Number(hostPort), Number(containerPort)),
    'Port mapping added'
  );
  const remove = useAction((id: string) => client.removePort(app, id), 'Port mapping removed');
  const valid = Number(hostPort) > 0 && Number(containerPort) > 0;

  return (
    <SettingsSection
      id="ports"
      title="Ports"
      description="Which port the app listens on inside its container, for each public port the proxy serves."
    >
      <Panel>
        <PanelList empty="No mappings. The first deploy adds one from the port in deku.toml or the image.">
          {data.ports.map((port) => (
            <PanelItem
              key={port.id}
              actions={
                <ConfirmButton
                  label="Remove"
                  confirmLabel="Remove mapping"
                  onConfirm={() => remove.mutate(port.id)}
                />
              }
            >
              <span className="font-mono text-[12.5px]">
                {port.host_port} <span className="text-ink-3">to container port</span>{' '}
                {port.container_port}
              </span>
            </PanelItem>
          ))}
        </PanelList>
        <AddForm
          label="Add port mapping"
          submit="Add mapping"
          ready={valid}
          pending={add.isPending}
          onSubmit={(done) => add.mutate(undefined, { onSuccess: done })}
        >
          <div className="grid grid-cols-2 gap-4">
            <Field label="Public port">
              <Input
                mono
                inputMode="numeric"
                value={hostPort}
                onChange={(e) => setHostPort(e.target.value)}
              />
            </Field>
            <Field label="Container port">
              <Input
                mono
                inputMode="numeric"
                value={containerPort}
                onChange={(e) => setContainerPort(e.target.value)}
              />
            </Field>
          </div>
        </AddForm>
      </Panel>
    </SettingsSection>
  );
}

/** The daemon refuses a shorter one. */
const MIN_PASSWORD = 8;

const ACCESS: Array<[AuthConfig['mode'], string, string]> = [
  ['none', 'Anyone', 'No sign-in.'],
  ['basic', 'Username and password', 'The browser asks for one shared sign-in.'],
  ['forward', 'Another service decides', 'Each request is sent to your auth service first.'],
];

function Access({ app, data }: Props) {
  const [mode, setMode] = useState<AuthConfig['mode']>(data.auth.mode);
  const [username, setUsername] = useState(data.auth.mode === 'basic' ? data.auth.username : '');
  const [password, setPassword] = useState('');
  const [url, setUrl] = useState(data.auth.mode === 'forward' ? data.auth.url : '');
  const save = useAction((auth: AuthConfig) => client.setAuth(app, auth), 'Access saved');

  const next: AuthConfig =
    mode === 'basic'
      ? { mode, username, password }
      : mode === 'forward'
        ? { mode, url }
        : { mode: 'none' };
  const cli =
    mode === 'basic'
      ? `deku auth enable ${app} --user ${username || '<user>'}`
      : mode === 'forward'
        ? `deku auth forward ${app} --url ${url || '<url>'}`
        : `deku auth disable ${app}`;
  const changed =
    mode !== data.auth.mode ||
    (data.auth.mode === 'basic' && (username !== data.auth.username || password !== '')) ||
    (data.auth.mode === 'forward' && url !== data.auth.url);

  const ready =
    mode === 'basic'
      ? username.trim() !== '' && password.length >= MIN_PASSWORD
      : mode === 'forward'
        ? url.trim() !== ''
        : true;

  return (
    <SettingsSection
      id="access"
      title="Access"
      description="Who can reach the app. The proxy checks every request."
    >
      <Panel commands={[cli]}>
        <form
          className="divide-y divide-line"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate(next, { onSuccess: () => setPassword('') });
          }}
        >
          <fieldset className="divide-y divide-line">
            <legend className="sr-only">Access mode</legend>
            {ACCESS.map(([value, label, hint]) => (
              <div key={value}>
                <label className="flex cursor-pointer items-start gap-3 px-4 py-2.5">
                  <input
                    type="radio"
                    name="access"
                    value={value}
                    checked={mode === value}
                    onChange={() => setMode(value)}
                    className="mt-0.5 size-4 shrink-0 accent-[var(--accent-fill)]"
                  />
                  <span className="min-w-0">
                    <span className="block text-[13px] font-medium">{label}</span>
                    <span className="block text-[12.5px] text-ink-2">{hint}</span>
                  </span>
                </label>
                {value === 'basic' && mode === 'basic' ? (
                  <div className="grid gap-4 px-4 pb-4 sm:grid-cols-2 sm:pl-11">
                    <Field label="Username">
                      <Input
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        autoComplete="off"
                      />
                    </Field>
                    <Field
                      label="Password"
                      hint={
                        data.auth.mode === 'basic'
                          ? `Needed to save a change. Replaces the current one; at least ${MIN_PASSWORD} characters.`
                          : `At least ${MIN_PASSWORD} characters.`
                      }
                    >
                      <Input
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        autoComplete="new-password"
                      />
                    </Field>
                  </div>
                ) : null}
                {value === 'forward' && mode === 'forward' ? (
                  <div className="px-4 pb-4 sm:pl-11">
                    <Field
                      label="Auth service URL"
                      hint="A 2xx response lets the request through; anything else is refused."
                    >
                      <Input
                        mono
                        value={url}
                        onChange={(e) => setUrl(e.target.value)}
                        placeholder="http://deku-auth-proxy:4180/oauth2/auth"
                      />
                    </Field>
                  </div>
                ) : null}
              </div>
            ))}
          </fieldset>
          {changed ? (
            <PanelActions>
              <Button type="submit" disabled={!ready || save.isPending}>
                Save access
              </Button>
            </PanelActions>
          ) : null}
        </form>
      </Panel>
    </SettingsSection>
  );
}

const CODES: Array<[Redirect['code'], string]> = [
  [301, '301 permanent'],
  [302, '302 temporary'],
  [307, '307 temporary, same method'],
  [308, '308 permanent, same method'],
];

function Redirects({ app, data }: Props) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [code, setCode] = useState<Redirect['code']>(301);
  const add = useAction(
    () => client.addRedirect(app, from.trim(), to.trim(), code),
    'Redirect added'
  );
  const remove = useAction((id: string) => client.removeRedirect(app, id), 'Redirect removed');

  return (
    <SettingsSection
      id="redirects"
      title="Redirects"
      description="Send an old path somewhere new. Each entry matches one exact path."
    >
      <Panel
        commands={[
          `deku redirects add ${app} ${from.trim() || '<path>'} ${to.trim() || '<target>'} --code ${code}`,
        ]}
      >
        <PanelList empty="No redirects.">
          {data.redirects.map((redirect) => (
            <PanelItem
              key={redirect.id}
              actions={
                <ConfirmButton
                  label="Remove"
                  confirmLabel="Remove redirect"
                  onConfirm={() => remove.mutate(redirect.id)}
                />
              }
            >
              <span className="flex flex-wrap items-center gap-x-2 font-mono text-[12.5px]">
                <span className="min-w-0 break-all">{redirect.from}</span>
                <ArrowRight aria-label="to" className="size-3 shrink-0 text-ink-3" />
                <span className="min-w-0 break-all">{redirect.to}</span>
                <span className="text-ink-3">{redirect.code}</span>
              </span>
            </PanelItem>
          ))}
        </PanelList>
        <AddForm
          label="Add redirect"
          submit="Add redirect"
          ready={Boolean(from.trim() && to.trim())}
          pending={add.isPending}
          onSubmit={(done) =>
            add.mutate(undefined, {
              onSuccess: () => {
                setFrom('');
                setTo('');
                done();
              },
            })
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Path">
              <Input
                mono
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                placeholder="/old-pricing"
              />
            </Field>
            <Field label="Send to">
              <Input
                mono
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder="/pricing"
              />
            </Field>
            <Field label="Status">
              <Select
                value={code}
                onChange={(e) => setCode(Number(e.target.value) as Redirect['code'])}
              >
                {CODES.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </AddForm>
      </Panel>
    </SettingsSection>
  );
}

function Maintenance({ app, data }: Props) {
  const toggle = useAction(
    (on: boolean) => client.setMaintenance(app, on),
    (_, on) => (on ? 'Maintenance page is on' : 'Maintenance page is off')
  );
  return (
    <SettingsSection id="maintenance" title="Maintenance">
      <Panel commands={[`deku maintenance ${data.maintenance ? 'off' : 'on'} ${app}`]}>
        <SettingRow
          as="div"
          label={
            <span className="inline-flex items-center gap-2">
              <Dot tone={data.maintenance ? 'warn' : 'idle'} />
              {data.maintenance ? 'Visitors see the maintenance page' : 'Off'}
            </span>
          }
          hint="Serves a maintenance page instead of the app. Replicas keep running, so turning it off is instant."
        >
          <Button
            onClick={() => toggle.mutate(!data.maintenance)}
            disabled={toggle.isPending}
            className="self-start sm:self-end"
          >
            {data.maintenance ? 'Turn off maintenance' : 'Turn on maintenance'}
          </Button>
        </SettingRow>
      </Panel>
    </SettingsSection>
  );
}

function Processes({ app, data }: Props) {
  const scaling = useScaling(app, data.processes);
  return (
    <SettingsSection
      id="processes"
      title="Processes"
      description="How many copies of each process run, and the most memory and CPU each copy may use. New limits apply from the next deploy."
    >
      <Panel
        commands={[
          `deku ps scale ${app} ${
            data.processes
              .map((process) => `${process.process_type}=${scaling.wanted(process)}`)
              .join(' ') || '<process>=<count>'
          }`,
        ]}
      >
        <PanelList empty="Processes appear after the first deploy, from the Procfile or the image.">
          {data.processes.map((process) => (
            <ProcessSettings
              key={process.process_type}
              app={app}
              process={process}
              scaling={scaling}
            />
          ))}
        </PanelList>
      </Panel>
      <ScalingChanges scaling={scaling} />
    </SettingsSection>
  );
}

function ProcessSettings({
  app,
  process,
  scaling,
}: {
  app: string;
  process: ProcessRecord;
  scaling: ReturnType<typeof useScaling>;
}) {
  const [memory, setMemory] = useState(process.memory_limit ?? '');
  const [cpu, setCpu] = useState(process.cpu_limit?.toString() ?? '');
  const save = useAction(
    () =>
      client.setLimits(
        app,
        process.process_type,
        memory.trim() || null,
        cpu.trim() ? Number(cpu) : null
      ),
    `Limits saved for ${process.process_type}. The next deploy applies them.`
  );
  const changed =
    memory.trim() !== (process.memory_limit ?? '') ||
    cpu.trim() !== (process.cpu_limit?.toString() ?? '');
  return (
    <li>
      <form
        className="grid grid-cols-2 items-start gap-x-5 gap-y-3 px-4 py-3.5 sm:grid-cols-[minmax(0,1fr)_auto_132px_132px]"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate(undefined);
        }}
      >
        <div className="min-w-0">
          <span className="block font-mono text-[13px] font-medium">{process.process_type}</span>
          <span className="block text-[12.5px] text-ink-2">
            {process.healthy} of {process.replicas} running
          </span>
        </div>
        <div className="flex flex-col items-start gap-1.5">
          <span aria-hidden="true" className="text-[12.5px] leading-[18px] font-medium">
            Replicas
          </span>
          <ReplicaStepper process={process} scaling={scaling} />
        </div>
        <Field label="Memory limit" hint="Such as 512m or 1g">
          <Input
            mono
            value={memory}
            onChange={(e) => setMemory(e.target.value)}
            placeholder="none"
          />
        </Field>
        <Field label="CPU limit" hint="Cores, such as 0.5">
          <Input
            mono
            inputMode="decimal"
            value={cpu}
            onChange={(e) => setCpu(e.target.value)}
            placeholder="none"
          />
        </Field>
        {changed ? (
          <div className="col-span-full flex justify-end">
            <Button type="submit" disabled={save.isPending}>
              Save limits
            </Button>
          </div>
        ) : null}
      </form>
    </li>
  );
}

const JOB_RESULT: Record<NonNullable<CronEntry['last_status']>, [string, Tone]> = {
  running: ['Running now', 'busy'],
  ok: ['Last run succeeded', 'ok'],
  failed: ['Last run failed', 'bad'],
  interrupted: ['Last run was interrupted', 'bad'],
};

function JobRuns({ job }: { job: CronEntry }) {
  const now = useNow();
  const next = job.next_run_at
    ? `Next run ${absolute(job.next_run_at)} your time`
    : 'This schedule is not valid, so the job never runs. Remove it and add it again.';
  if (!job.last_status || !job.last_run_at) {
    return <span className="mt-1 block text-[12.5px] text-ink-2">Not run yet. {next}</span>;
  }
  const [label, tone] = JOB_RESULT[job.last_status];
  const code = job.last_exit_code ? ` with exit code ${job.last_exit_code}` : '';
  return (
    <span className="mt-1 block text-[12.5px] text-ink-2">
      <span className="inline-flex items-center gap-1.5">
        <Dot tone={tone} />
        {label}
        {code}, started {relative(job.last_run_at, now)}
      </span>
      <span className="block">{next}</span>
    </span>
  );
}

function ScheduledJobs({ app, data }: Props) {
  const [schedule, setSchedule] = useState('');
  const [command, setCommand] = useState('');
  const add = useAction(() => client.addCron(app, schedule, command), 'Job scheduled');
  const remove = useAction((id: string) => client.removeCron(app, id), 'Job removed');
  return (
    <SettingsSection
      id="cron"
      title="Scheduled jobs"
      description="Commands that run on a schedule in a fresh container from the app's live production image. Schedules are in UTC, and the output is in the app's logs."
    >
      <Panel
        commands={[
          `deku cron add ${app} '${schedule.trim() || '0 3 * * *'}' '${command.trim() || '<command>'}'`,
        ]}
      >
        <PanelList empty="No scheduled jobs.">
          {data.cron.map((job) => (
            <PanelItem
              key={job.id}
              actions={
                <ConfirmButton
                  label="Remove"
                  confirmLabel="Remove job"
                  onConfirm={() => remove.mutate(job.id)}
                />
              }
            >
              <span className="block font-mono text-[12.5px] break-all">{job.command}</span>
              <span className="block font-mono text-[12px] text-ink-3">{job.schedule}</span>
              <JobRuns job={job} />
            </PanelItem>
          ))}
        </PanelList>
        <AddForm
          label="Add job"
          submit="Add job"
          ready={Boolean(schedule.trim() && command.trim())}
          pending={add.isPending}
          onSubmit={(done) =>
            add.mutate(undefined, {
              onSuccess: () => {
                setSchedule('');
                setCommand('');
                done();
              },
            })
          }
        >
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <Field label="Schedule" hint="Minute, hour, day, month, weekday, in UTC.">
              <Input
                mono
                value={schedule}
                onChange={(e) => setSchedule(e.target.value)}
                placeholder="0 3 * * *"
              />
            </Field>
            <Field label="Command">
              <Input
                mono
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="bun run jobs/cleanup.ts"
              />
            </Field>
          </div>
        </AddForm>
      </Panel>
    </SettingsSection>
  );
}

function Environments({ app, data }: Props) {
  const [slug, setSlug] = useState('');
  const add = useAction(
    (value: string) => client.addEnvironment(app, value),
    'Environment created'
  );
  const remove = useAction(
    (value: string) => client.removeEnvironment(app, value),
    'Environment removed'
  );
  return (
    <SettingsSection
      id="environments"
      title="Environments"
      description="Staging and preview targets for the same app. Each one has its own hostname, its own live release, and config that can override the app-wide values."
    >
      <Panel commands={[`deku env create ${app} ${slug.trim() || 'staging'}`]}>
        <PanelList empty="Only production so far.">
          {data.environments.map((env) => (
            <PanelItem
              key={env.slug}
              actions={
                env.slug === 'production' ? (
                  <span className="pr-2 text-[12.5px] text-ink-3">Always present</span>
                ) : (
                  <ConfirmButton
                    label="Remove"
                    confirmLabel="Remove environment"
                    onConfirm={() => remove.mutate(env.slug)}
                  />
                )
              }
            >
              <span className="block font-mono text-[13px] font-medium">{env.slug}</span>
              <span className="block text-[12.5px] break-words text-ink-2">
                {[
                  env.hostname,
                  env.live_release ? `release ${env.live_release}` : 'nothing deployed yet',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </PanelItem>
          ))}
        </PanelList>
        <AddForm
          label="Create environment"
          submit="Create environment"
          ready={Boolean(slug.trim())}
          pending={add.isPending}
          onSubmit={(done) =>
            add.mutate(slug.trim(), {
              onSuccess: () => {
                setSlug('');
                done();
              },
            })
          }
        >
          <Field label="Name" hint="Lowercase, such as staging or preview.">
            <Input
              mono
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="staging"
            />
          </Field>
        </AddForm>
      </Panel>
    </SettingsSection>
  );
}

function Storage({ app, data }: Props) {
  const store = useQuery(q.objectStore());
  const [hostPath, setHostPath] = useState('');
  const [path, setPath] = useState('');
  const [prefix, setPrefix] = useState(`apps/${app}/`);
  const addMount = useAction(
    () => client.addMount(app, hostPath.trim(), path.trim()),
    'Directory added. It is mounted from the next deploy.'
  );
  const removeMount = useAction((id: string) => client.removeMount(app, id), 'Directory removed');
  const link = useAction(() => client.linkObjectStore(app, prefix.trim()), 'Object store linked');
  const unlink = useAction(() => client.unlinkObjectStore(app), 'Object store unlinked');

  return (
    <SettingsSection id="storage" title="Storage">
      <Panel
        title="Persistent directories"
        description="Files written here survive deploys and restarts. Everything else in the container is replaced on the next deploy."
        commands={[
          `deku storage mount ${app} ${hostPath.trim() || '<host-path>'} ${path.trim() || '<container-path>'}`,
        ]}
      >
        <PanelList empty="No persistent directories.">
          {data.mounts.map((mount) => (
            <PanelItem
              key={mount.id}
              actions={
                <ConfirmButton
                  label="Remove"
                  confirmLabel="Remove; files stay on disk"
                  onConfirm={() => removeMount.mutate(mount.id)}
                />
              }
            >
              <span className="block font-mono text-[12.5px] break-all">
                {mount.container_path}
              </span>
              <span className="block font-mono text-[12px] break-all text-ink-3">
                on the host at {mount.host_path}
              </span>
            </PanelItem>
          ))}
        </PanelList>
        <AddForm
          label="Add directory"
          submit="Add directory"
          ready={Boolean(hostPath.trim() && path.trim())}
          pending={addMount.isPending}
          onSubmit={(done) =>
            addMount.mutate(undefined, {
              onSuccess: () => {
                setHostPath('');
                setPath('');
                done();
              },
            })
          }
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Directory on the server">
              <Input
                mono
                value={hostPath}
                onChange={(e) => setHostPath(e.target.value)}
                placeholder={`/var/lib/deku/storage/${app}/uploads`}
              />
            </Field>
            <Field label="Path in the container">
              <Input
                mono
                value={path}
                onChange={(e) => setPath(e.target.value)}
                placeholder="/app/uploads"
              />
            </Field>
          </div>
        </AddForm>
      </Panel>

      <Panel
        title="Object store credentials"
        description="Give the app S3 credentials for a folder in the host's object store. They appear in Config as S3_* variables."
        commands={[
          data.object_store
            ? `deku objectstore unlink ${app}`
            : `deku objectstore link ${app} --prefix ${prefix.trim() || `apps/${app}/`}`,
        ]}
      >
        {data.object_store ? (
          <ul>
            <PanelItem
              actions={
                <ConfirmButton
                  label="Unlink"
                  confirmLabel="Unlink; credentials are removed"
                  onConfirm={() => unlink.mutate(undefined)}
                />
              }
            >
              <span className="font-mono text-[12.5px] break-all">
                s3://{data.object_store.bucket}/{data.object_store.prefix}
              </span>
            </PanelItem>
          </ul>
        ) : store.data ? (
          <AddForm
            label="Link object store"
            submit="Link object store"
            ready={Boolean(prefix.trim())}
            pending={link.isPending}
            onSubmit={(done) => link.mutate(undefined, { onSuccess: done })}
          >
            <Field label="Folder" hint={`In the ${store.data.bucket} bucket.`}>
              <Input mono value={prefix} onChange={(e) => setPrefix(e.target.value)} />
            </Field>
          </AddForm>
        ) : (
          <p className="px-4 py-3.5 text-[13px] text-ink-2">
            This host has no object store.{' '}
            <Link
              to="/settings"
              hash="object-store"
              className="text-ink underline underline-offset-[3px]"
            >
              Connect one in Settings
            </Link>{' '}
            first.
          </p>
        )}
      </Panel>
    </SettingsSection>
  );
}

function Networks({ app, data }: Props) {
  const networks = useQuery(q.networks());
  const available = (networks.data ?? []).filter(
    (network) => network.name !== 'deku' && !data.networks.includes(network.name)
  );
  const [choice, setChoice] = useState('');
  const attach = useAction(
    (name: string) => client.attachNetwork(app, name),
    'Network attached to the running containers'
  );
  const detach = useAction((name: string) => client.detachNetwork(app, name), 'Network detached');
  const selected = choice || available[0]?.name || '';

  return (
    <SettingsSection
      id="networks"
      title="Networks"
      description="Every app is on the private deku network with its services. Attach another network to reach containers Deku does not manage."
    >
      <Panel commands={[`deku network attach ${app} ${selected || '<network>'}`]}>
        <ul className="divide-y divide-line">
          <PanelItem
            actions={<span className="pr-2 text-[12.5px] text-ink-3">Always attached</span>}
          >
            <span className="font-mono text-[12.5px]">deku</span>
          </PanelItem>
          {data.networks.map((name) => (
            <PanelItem
              key={name}
              actions={
                <ConfirmButton
                  label="Detach"
                  confirmLabel="Detach network"
                  onConfirm={() => detach.mutate(name)}
                />
              }
            >
              <span className="font-mono text-[12.5px]">{name}</span>
            </PanelItem>
          ))}
        </ul>
        {available.length > 0 ? (
          <AddForm
            label="Attach network"
            submit="Attach network"
            ready={Boolean(selected)}
            pending={attach.isPending}
            onSubmit={(done) => attach.mutate(selected, { onSuccess: done })}
          >
            <Field label="Network">
              <Select value={selected} onChange={(e) => setChoice(e.target.value)}>
                {available.map((network) => (
                  <option key={network.name}>{network.name}</option>
                ))}
              </Select>
            </Field>
          </AddForm>
        ) : (
          <p className="px-4 py-3 text-[12.5px] text-ink-2">
            Create a network on the{' '}
            <Link to="/host" className="text-ink underline underline-offset-[3px]">
              Host page
            </Link>{' '}
            to attach it here.
          </p>
        )}
      </Panel>
    </SettingsSection>
  );
}

function DeployTokens({ app, data }: Props) {
  const now = useNow();
  const [name, setName] = useState('');
  const [secret, setSecret] = useState<string | null>(null);
  const create = useAction((label: string) => client.createToken(app, label), 'Token created');
  const revoke = useAction((id: string) => client.revokeToken(app, id), 'Token revoked');

  return (
    <SettingsSection
      id="tokens"
      title="Deploy tokens"
      description="Let CI deploy this app, and only this app, without the dashboard token."
    >
      <Panel commands={[`deku deploy token create ${app} --name ${name.trim() || 'ci'}`]}>
        {secret ? (
          <SecretOnce key={secret} secret={secret}>
            Copy the token now. It is not shown again.
          </SecretOnce>
        ) : null}
        <PanelList empty="No deploy tokens.">
          {data.tokens.map((token) => (
            <PanelItem
              key={token.id}
              actions={
                <ConfirmButton
                  label="Revoke"
                  confirmLabel="Revoke; CI using it fails"
                  onConfirm={() => revoke.mutate(token.id)}
                />
              }
            >
              <span className="block text-[13px] font-medium">{token.name}</span>
              <span className="block text-[12.5px] text-ink-2">
                <span className="font-mono">{token.prefix}…</span> · created{' '}
                {relative(token.created_at, now)} ·{' '}
                {token.last_used_at
                  ? `last used ${relative(token.last_used_at, now)}`
                  : 'never used'}
              </span>
            </PanelItem>
          ))}
        </PanelList>
        <AddForm
          label="Create token"
          submit="Create token"
          ready={Boolean(name.trim())}
          pending={create.isPending}
          onSubmit={(done) =>
            create.mutate(name, {
              onSuccess: (result) => {
                setSecret(result.secret);
                setName('');
                done();
              },
            })
          }
        >
          <Field label="Name" hint="Where it will be used, such as github-actions.">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="github-actions"
            />
          </Field>
        </AddForm>
      </Panel>
    </SettingsSection>
  );
}

function DangerZone({ app }: { app: string }) {
  const navigate = useNavigate();
  const destroy = useAction(() => client.destroyApp(app), `Destroyed ${app}`);
  return (
    <SettingsSection id="danger" title="Danger zone">
      <DestroyForm
        name={app}
        action="Destroy app"
        command={`deku apps destroy ${app}`}
        pending={destroy.isPending}
        onDestroy={() => destroy.mutate(undefined, { onSuccess: () => void navigate({ to: '/' }) })}
      >
        Destroying <span className="font-mono text-ink">{app}</span> stops its containers and
        deletes its config, domains, logs and deploy history. It cannot be undone. Linked services
        and their data are kept, and so are the images Docker built.
      </DestroyForm>
    </SettingsSection>
  );
}
