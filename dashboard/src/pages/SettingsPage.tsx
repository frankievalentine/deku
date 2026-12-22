import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { client } from '../api/client';
import { DekuUpdate } from '../components/DekuUpdate';
import { SecretOnce } from '../components/SecretOnce';
import {
  AddForm,
  Panel,
  PanelActions,
  PanelItem,
  PanelList,
  PanelLoading,
  SettingRow,
  SettingsLayout,
  SettingsSection,
  Switch,
} from '../components/Settings';
import {
  Button,
  ConfirmButton,
  Dot,
  Field,
  Input,
  LoadError,
  type SectionGroup,
  Select,
  useTitle,
} from '../components/ui';
import { useAction } from '../lib/actions';
import { absolute, useNow } from '../lib/format';
import { setPrefs, type ThemeMode, usePrefs } from '../lib/prefs';
import { q } from '../lib/queries';
import type { ObjectStore } from '../lib/types';

const THEMES: Array<[ThemeMode, string]> = [
  ['system', 'System'],
  ['light', 'Light'],
  ['dark', 'Dark'],
];

const GROUPS: SectionGroup[] = [
  {
    label: 'Host',
    items: [
      ['version', 'Version'],
      ['certificates', 'Certificates'],
      ['object-store', 'Object store'],
      ['ssh-keys', 'SSH keys'],
    ],
  },
  {
    label: 'Dashboard',
    items: [
      ['token', 'Dashboard token'],
      ['appearance', 'Appearance'],
    ],
  },
];
const SECTIONS = GROUPS.flatMap((group) => group.items);

export function SettingsPage() {
  useTitle('Settings');
  return (
    <div className="mx-auto max-w-[1280px]">
      <h1 className="font-display mb-6 text-[26px] leading-tight">Settings</h1>
      <SettingsLayout items={SECTIONS} groups={GROUPS}>
        <Version />
        <Certificates />
        <ObjectStoreSettings />
        <SshKeys />
        <DashboardToken />
        <Appearance />
      </SettingsLayout>
    </div>
  );
}

function Appearance() {
  const prefs = usePrefs();
  return (
    <SettingsSection id="appearance" title="Appearance">
      <Panel>
        <SettingRow as="div" label="Theme" hint="Saved in this browser.">
          <fieldset className="rounded-ui inline-flex self-start border border-line-2 bg-sunk p-0.5 sm:self-end">
            <legend className="sr-only">Theme</legend>
            {THEMES.map(([value, label]) => (
              <label
                key={value}
                className={`cursor-pointer rounded-[3px] border px-3 py-0.5 text-[13px] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent pointer-coarse:py-2 ${
                  prefs.theme === value
                    ? 'border-line-2 bg-surface font-medium text-ink'
                    : 'border-transparent text-ink-2 hover:text-ink'
                }`}
              >
                <input
                  type="radio"
                  name="theme"
                  value={value}
                  checked={prefs.theme === value}
                  onChange={() => setPrefs({ theme: value })}
                  className="sr-only"
                />
                {label}
              </label>
            ))}
          </fieldset>
        </SettingRow>
      </Panel>
    </SettingsSection>
  );
}

function DashboardToken() {
  const token = useQuery(q.token());
  const now = useNow();
  const [secret, setSecret] = useState<string | null>(null);
  const rotate = useAction(
    () => client.rotateToken(),
    'Token rotated. Other browsers are signed out.'
  );
  const signOut = useAction(() => client.signOut());

  const expires = token.data?.expires_at ?? null;
  const daysLeft = expires ? Math.round((new Date(expires).getTime() - now) / 86_400_000) : null;

  return (
    <SettingsSection
      id="token"
      title="Dashboard token"
      description="Signs a browser in, and lets scripts use the API."
    >
      <Panel commands={['deku dashboard reset-token']}>
        {secret ? (
          <SecretOnce key={secret} secret={secret}>
            Copy the new token now. It is not shown again. This browser stays signed in.
          </SecretOnce>
        ) : null}
        <SettingRow
          as="div"
          label={
            !token.data ? (
              'Token'
            ) : expires ? (
              <span className={daysLeft !== null && daysLeft < 7 ? 'text-warn-ink' : ''}>
                Expires <span title={absolute(expires)}>in {daysLeft} days</span>
              </span>
            ) : (
              'Does not expire'
            )
          }
          hint="Rotating it signs out every other browser and script that uses it."
        >
          <ConfirmButton
            size="md"
            variant="secondary"
            className="self-start sm:self-end"
            label="Rotate token"
            confirmLabel="Rotate and sign out others"
            disabled={rotate.isPending}
            onConfirm={() =>
              rotate.mutate(undefined, { onSuccess: (result) => setSecret(result.secret) })
            }
          />
        </SettingRow>
        <SettingRow as="div" label="This browser" hint="You need the token to sign in again.">
          <Button
            className="self-start sm:self-end"
            disabled={signOut.isPending}
            onClick={() => signOut.mutate(undefined, { onSuccess: () => window.location.reload() })}
          >
            Sign out
          </Button>
        </SettingRow>
      </Panel>
    </SettingsSection>
  );
}

function Version() {
  return (
    <SettingsSection id="version" title="Version">
      <DekuUpdate />
    </SettingsSection>
  );
}

const LETS_ENCRYPT = 'https://acme-v02.api.letsencrypt.org/directory';
const LETS_ENCRYPT_STAGING = 'https://acme-staging-v02.api.letsencrypt.org/directory';

const CERTIFICATES =
  'Angie requests a certificate for each domain you add to an app, and keeps it renewed.';

function Certificates() {
  const acme = useQuery(q.acme());
  const [email, setEmail] = useState<string | null>(null);
  const [directory, setDirectory] = useState<string | null>(null);
  const [dnsToken, setDnsToken] = useState('');
  const save = useAction(
    (next: {
      custom_domains?: boolean;
      wildcard?: boolean;
      email?: string | null;
      directory?: string;
    }) => client.setAcme(next),
    'Certificate settings saved'
  );
  const saveToken = useAction(
    (token: string) => client.setDnsToken(token),
    'Token verified and saved. Requesting the wildcard certificate.'
  );

  if (acme.isError) {
    return (
      <SettingsSection id="certificates" title="Certificates" description={CERTIFICATES}>
        <LoadError what="the certificate settings" onRetry={() => void acme.refetch()} />
      </SettingsSection>
    );
  }
  const a = acme.data;
  if (!a) {
    return (
      <SettingsSection id="certificates" title="Certificates" description={CERTIFICATES}>
        <Panel>
          <PanelLoading what="the certificate settings" />
        </Panel>
      </SettingsSection>
    );
  }

  const emailValue = email ?? a.email ?? '';
  const directoryValue = directory ?? a.directory;
  const standard = a.directory === LETS_ENCRYPT || a.directory === LETS_ENCRYPT_STAGING;
  const changed = emailValue.trim() !== (a.email ?? '') || directoryValue !== a.directory;
  const wildcardTone =
    a.wildcard.status === 'issued' ? 'ok' : a.wildcard.status === 'pending' ? 'busy' : 'idle';

  return (
    <SettingsSection id="certificates" title="Certificates" description={CERTIFICATES}>
      <Panel title="App domains" commands={['deku acme status']}>
        <SettingRow
          compact
          label="Request certificates automatically"
          hint="Port 80 must be open for the challenge."
        >
          <Switch
            checked={a.custom_domains}
            disabled={save.isPending}
            onChange={(event) => save.mutate({ custom_domains: event.target.checked })}
          />
        </SettingRow>
        <form
          className="divide-y divide-line"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate(
              {
                email: emailValue.trim() || null,
                ...(directoryValue === a.directory ? {} : { directory: directoryValue }),
              },
              {
                onSuccess: () => {
                  setEmail(null);
                  setDirectory(null);
                },
              }
            );
          }}
        >
          <SettingRow
            label="Contact email"
            hint="Let's Encrypt writes here about this host's account."
          >
            <Input
              type="email"
              className="w-full"
              value={emailValue}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ops@example.com"
            />
          </SettingRow>
          {standard ? (
            <SettingRow
              label="Certificate authority"
              hint={
                directoryValue === LETS_ENCRYPT_STAGING
                  ? 'Browsers do not trust staging certificates. Switch back once issuance works.'
                  : 'Staging has much higher rate limits, for testing a new setup.'
              }
            >
              <Select
                className="w-full"
                value={directoryValue}
                onChange={(event) => setDirectory(event.target.value)}
              >
                <option value={LETS_ENCRYPT}>Let's Encrypt</option>
                <option value={LETS_ENCRYPT_STAGING}>Let's Encrypt staging (untrusted)</option>
              </Select>
            </SettingRow>
          ) : (
            <SettingRow
              as="div"
              label="Certificate authority"
              hint="A custom ACME directory, set as directory in the daemon config."
            >
              <span className="font-mono text-[12.5px] break-all">{a.directory}</span>
            </SettingRow>
          )}
          {changed ? (
            <PanelActions>
              <Button
                variant="ghost"
                onClick={() => {
                  setEmail(null);
                  setDirectory(null);
                }}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={save.isPending}>
                Save certificate settings
              </Button>
            </PanelActions>
          ) : null}
        </form>
      </Panel>

      <Panel
        title="Wildcard certificate"
        description={`One certificate for every hostname Deku generates under ${
          a.global_domain ?? 'the global domain'
        }, including staging and preview addresses, and the dashboard if you publish it.`}
      >
        <SettingRow
          as="div"
          label="Global domain"
          hint="Set as global_domain in the daemon config. Apps get hostnames under it."
        >
          <span className="font-mono text-[12.5px] break-all">{a.global_domain ?? 'not set'}</span>
        </SettingRow>
        <SettingRow
          compact
          label="Request and renew automatically"
          hint={
            <span className="inline-flex items-center gap-1.5">
              <Dot tone={wildcardTone} pulse={a.wildcard.status === 'pending'} />
              {a.wildcard.status === 'issued'
                ? `Issued for *.${a.global_domain}`
                : a.wildcard.status === 'pending'
                  ? 'Requesting'
                  : a.wildcard.token_set
                    ? 'Off'
                    : 'Off. Add a Cloudflare API token first.'}
            </span>
          }
        >
          <Switch
            checked={a.wildcard.enabled}
            disabled={save.isPending || (!a.wildcard.token_set && !a.wildcard.enabled)}
            onChange={(event) => save.mutate({ wildcard: event.target.checked })}
          />
        </SettingRow>
        <AddForm
          label={a.wildcard.token_set ? 'Replace Cloudflare API token' : 'Add Cloudflare API token'}
          submit="Verify and save"
          ready={Boolean(dnsToken.trim())}
          pending={saveToken.isPending}
          onSubmit={(done) =>
            saveToken.mutate(dnsToken, {
              onSuccess: () => {
                setDnsToken('');
                done();
              },
            })
          }
        >
          <Field
            label="Cloudflare API token"
            hint="Deku answers the DNS challenge with it. Needs Zone:Read and DNS:Edit for the zone."
          >
            <Input
              mono
              type="password"
              value={dnsToken}
              onChange={(e) => setDnsToken(e.target.value)}
              autoComplete="off"
            />
          </Field>
        </AddForm>
      </Panel>
    </SettingsSection>
  );
}

/** The endpoint each provider uses, and the region it expects. */
const PROVIDERS: Record<string, { endpoint: string; region: string }> = {
  'Cloudflare R2': { endpoint: 'https://<account-id>.r2.cloudflarestorage.com', region: 'auto' },
  'AWS S3': { endpoint: 'https://s3.us-east-1.amazonaws.com', region: 'us-east-1' },
  'Backblaze B2': {
    endpoint: 'https://s3.us-west-004.backblazeb2.com',
    region: 'us-west-004',
  },
  'DigitalOcean Spaces': { endpoint: 'https://nyc3.digitaloceanspaces.com', region: 'nyc3' },
  MinIO: { endpoint: 'https://minio.example.com', region: 'us-east-1' },
  'Other S3-compatible': { endpoint: 'https://s3.example.com', region: 'us-east-1' },
};

function ObjectStoreSettings() {
  const store = useQuery(q.objectStore());
  const [editing, setEditing] = useState(false);
  const test = useAction(
    () => client.testObjectStore(),
    (result) => result.detail
  );
  const remove = useAction(() => client.removeObjectStore(), 'Object store removed');

  return (
    <SettingsSection
      id="object-store"
      title="Object store"
      description="Backups and retained deploy artifacts are written here. Any S3-compatible storage works."
    >
      {store.isError ? (
        <LoadError what="the object store" onRetry={() => void store.refetch()} />
      ) : store.isPending ? (
        <Panel>
          <PanelLoading what="the object store" />
        </Panel>
      ) : (
        <Panel commands={[store.data ? 'deku objectstore test' : 'deku objectstore setup']}>
          {editing ? (
            <ObjectStoreForm initial={store.data ?? null} onDone={() => setEditing(false)} />
          ) : store.data ? (
            <>
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 px-4 py-3.5 text-[13px] sm:grid-cols-4">
                <Fact label="Provider">{store.data.provider}</Fact>
                <Fact label="Bucket" mono>
                  {store.data.bucket}
                </Fact>
                <Fact label="Region" mono>
                  {store.data.region}
                </Fact>
                <Fact label="Access key" mono>
                  {store.data.access_key_id}
                </Fact>
                <div className="col-span-full">
                  <dt className="text-[12px] text-ink-3">Endpoint</dt>
                  <dd className="mt-0.5 font-mono text-[12.5px] break-all">
                    {store.data.endpoint}
                  </dd>
                </div>
              </dl>
              <PanelActions>
                <ConfirmButton
                  size="md"
                  label="Remove"
                  confirmLabel="Remove; backups stop"
                  onConfirm={() => remove.mutate(undefined)}
                />
                <Button variant="ghost" onClick={() => setEditing(true)}>
                  Change
                </Button>
                <Button onClick={() => test.mutate(undefined)} disabled={test.isPending}>
                  {test.isPending ? 'Testing…' : 'Test connection'}
                </Button>
              </PanelActions>
            </>
          ) : (
            <SettingRow
              as="div"
              label="Not connected"
              hint="Services cannot be backed up until there is a store."
            >
              <Button className="self-start sm:self-end" onClick={() => setEditing(true)}>
                Connect object store
              </Button>
            </SettingRow>
          )}
        </Panel>
      )}
    </SettingsSection>
  );
}

function ObjectStoreForm({ initial, onDone }: { initial: ObjectStore | null; onDone: () => void }) {
  const [draft, setDraft] = useState<ObjectStore>(
    initial ?? {
      provider: 'Cloudflare R2',
      endpoint: '',
      bucket: '',
      region: 'auto',
      access_key_id: '',
      path_style: false,
    }
  );
  const [secret, setSecret] = useState('');
  const example = PROVIDERS[draft.provider] ?? PROVIDERS['Other S3-compatible'];
  const ready = Boolean(
    secret && draft.endpoint.trim() && draft.bucket.trim() && draft.access_key_id.trim()
  );
  const save = useAction(
    ({ next, key }: { next: ObjectStore; key: string }) => client.setObjectStore(next, key),
    'Object store saved'
  );
  const set =
    (key: 'endpoint' | 'bucket' | 'region' | 'access_key_id') =>
    (event: { target: { value: string } }) =>
      setDraft((value) => ({ ...value, [key]: event.target.value }));

  return (
    <form
      className="grid gap-4 p-4 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({ next: draft, key: secret }, { onSuccess: onDone });
      }}
    >
      <Field label="Provider">
        <Select
          autoFocus
          value={draft.provider}
          onChange={(event) => {
            const provider = event.target.value;
            // The region follows the provider until someone has typed their own.
            setDraft((value) => ({
              ...value,
              provider,
              region:
                value.region === PROVIDERS[value.provider]?.region
                  ? (PROVIDERS[provider]?.region ?? value.region)
                  : value.region,
            }));
          }}
        >
          {Object.keys(PROVIDERS).map((provider) => (
            <option key={provider}>{provider}</option>
          ))}
        </Select>
      </Field>
      <Field label="Endpoint" hint="The S3 address your provider gives you, with https://.">
        <Input
          mono
          value={draft.endpoint}
          onChange={set('endpoint')}
          placeholder={example.endpoint}
        />
      </Field>
      <Field label="Bucket">
        <Input mono value={draft.bucket} onChange={set('bucket')} placeholder="deku-backups" />
      </Field>
      <Field label="Region">
        <Input mono value={draft.region} onChange={set('region')} placeholder={example.region} />
      </Field>
      <Field label="Access key ID">
        <Input
          mono
          value={draft.access_key_id}
          onChange={set('access_key_id')}
          autoComplete="off"
        />
      </Field>
      <Field label="Secret access key" hint="Required each time the settings are saved.">
        <Input
          mono
          type="password"
          value={secret}
          onChange={(e) => setSecret(e.target.value)}
          autoComplete="off"
        />
      </Field>
      <label className="flex items-center gap-2 text-[13px] sm:col-span-2">
        <input
          type="checkbox"
          checked={draft.path_style}
          onChange={(e) => setDraft((value) => ({ ...value, path_style: e.target.checked }))}
          className="size-4 accent-[var(--accent-fill)]"
        />
        Use path-style URLs (MinIO and some self-hosted stores need this)
      </label>
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" disabled={!ready || save.isPending}>
          Save object store
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function SshKeys() {
  const keys = useQuery(q.sshKeys());
  const [name, setName] = useState('');
  const [publicKey, setPublicKey] = useState('');
  const add = useAction(
    ({ label, key }: { label: string; key: string }) => client.addSshKey(label, key),
    'Key added'
  );
  const remove = useAction((keyName: string) => client.removeSshKey(keyName), 'Key removed');

  return (
    <SettingsSection
      id="ssh-keys"
      title="SSH keys"
      description="These keys can deploy with git push over SSH."
    >
      {keys.isError ? (
        <LoadError what="the SSH keys" onRetry={() => void keys.refetch()} />
      ) : !keys.data ? (
        <Panel>
          <PanelLoading what="the SSH keys" />
        </Panel>
      ) : (
        <Panel commands={['deku ssh add <name> <key-or-path>']}>
          <PanelList empty="No keys yet.">
            {keys.data.map((key) => (
              <PanelItem
                key={key.name}
                actions={
                  <ConfirmButton
                    label="Remove"
                    confirmLabel="Remove key"
                    onConfirm={() => remove.mutate(key.name)}
                  />
                }
              >
                <span className="block text-[13px] font-medium">{key.name}</span>
                <span className="block font-mono text-[12px] break-all text-ink-3">
                  {key.fingerprint ?? 'fingerprint unavailable'}
                </span>
              </PanelItem>
            ))}
          </PanelList>
          <AddForm
            label="Add key"
            submit="Add key"
            ready={Boolean(name.trim() && publicKey.trim())}
            pending={add.isPending}
            onSubmit={(done) =>
              add.mutate(
                { label: name, key: publicKey },
                {
                  onSuccess: () => {
                    setName('');
                    setPublicKey('');
                    done();
                  },
                }
              )
            }
          >
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,3fr)]">
              <Field label="Name">
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="laptop"
                />
              </Field>
              <Field label="Public key">
                <Input
                  mono
                  value={publicKey}
                  onChange={(e) => setPublicKey(e.target.value)}
                  placeholder="ssh-ed25519 AAAA… you@laptop"
                />
              </Field>
            </div>
          </AddForm>
        </Panel>
      )}
    </SettingsSection>
  );
}

function Fact({
  label,
  mono = false,
  children,
}: {
  label: string;
  mono?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[12px] text-ink-3">{label}</dt>
      <dd className={`mt-0.5 truncate ${mono ? 'font-mono text-[12.5px]' : ''}`}>{children}</dd>
    </div>
  );
}
