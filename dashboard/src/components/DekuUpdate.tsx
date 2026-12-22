import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { client } from '../api/client';
import { useAction } from '../lib/actions';
import { relative, useNow } from '../lib/format';
import { keys, q } from '../lib/queries';
import { Panel, PanelLoading, SettingRow } from './Settings';
import { Button, ConfirmButton, Dot, LoadError } from './ui';

const INSTALL = 'curl -fsSL https://get-deku.vercel.app/install.sh | sudo bash';

/** What is installed, what is available, and the button that closes the gap. */
export function DekuUpdate() {
  const cache = useQueryClient();
  const host = useQuery(q.host());
  const update = useQuery(q.update());
  const now = useNow();
  const start = useAction((version: string) => client.startUpdate(version));

  const running = update.data?.state === 'running';
  // The new release ships its own dashboard, so the page that watched it install is out of date.
  const watched = useRef(false);
  useEffect(() => {
    if (running) watched.current = true;
    else if (watched.current && update.data) {
      watched.current = false;
      if (update.data.state === 'updated') window.location.reload();
      else void cache.invalidateQueries({ queryKey: keys.host });
    }
  }, [running, update.data, cache]);

  // The page opens here from "Update to", and again after the reload that ends an update.
  const loaded = host.isSuccess && update.isSuccess;
  useEffect(() => {
    if (loaded && window.location.hash === '#version') {
      document.getElementById('version')?.scrollIntoView();
    }
  }, [loaded]);

  if (host.isError) {
    return <LoadError what="the version" onRetry={() => void host.refetch()} />;
  }
  if (!host.data) {
    return (
      <Panel>
        <PanelLoading what="the version" />
      </Panel>
    );
  }
  const h = host.data;
  const u = update.data;

  if (u && running) {
    return (
      <Panel>
        <div role="status" className="px-4 py-3.5">
          <p className="flex items-center gap-2 text-[13px] font-medium">
            <Dot tone="busy" pulse />
            Updating to {u.target}
          </p>
          <p className="mt-0.5 max-w-prose text-[12.5px] text-ink-2">
            {update.isError
              ? 'Deku is restarting. This page picks up again when it is back.'
              : 'Your apps keep running. Deku restarts near the end, and this page reloads when it is done.'}
          </p>
          <UpdateLog lines={u.log} />
        </div>
      </Panel>
    );
  }

  const latest = h.latest_version;
  const failed =
    u && u.target === latest && ['failed', 'restored', 'broken'].includes(u.state) ? u : null;

  const available = Boolean(latest) && h.update_available;

  return (
    <Panel
      commands={
        !available ? ['deku update --check'] : u?.supported ? ['deku update'] : u ? [INSTALL] : []
      }
    >
      {failed ? (
        <div className="px-4 py-3">
          <p className="flex items-start gap-2 text-[13px] font-medium">
            <Dot tone="bad" className="mt-[6px]" />
            {failed.state === 'failed'
              ? `The update to ${failed.target} failed before anything was replaced.`
              : failed.state === 'restored'
                ? `${failed.target} did not start, so ${failed.from} was put back and is running.`
                : `${failed.target} did not start, and neither did ${failed.from} when it was put back. Check journalctl -u deku -n 100 on the server.`}
          </p>
          <details className="mt-1">
            <summary className="inline-flex min-h-[24px] cursor-pointer items-center text-[12.5px] text-ink underline underline-offset-[3px]">
              Show what happened
            </summary>
            <UpdateLog lines={failed.log} />
          </details>
        </div>
      ) : null}
      <SettingRow
        as="div"
        label={
          !latest ? (
            h.version === 'unknown' ? (
              'Version unknown'
            ) : (
              `Deku ${h.version}`
            )
          ) : available ? (
            <span className="inline-flex items-center gap-2">
              <Dot tone={failed ? 'idle' : 'accent'} />
              {latest} is available
            </span>
          ) : (
            <span className="inline-flex items-center gap-2">
              <Dot tone="ok" />
              Deku {h.version} is the latest release
            </span>
          )
        }
        hint={
          <>
            {!latest
              ? 'Could not look up the latest release on GitHub. '
              : available
                ? `This host runs ${h.version}. `
                : u?.state === 'updated' && u.target === h.version && u.started_at
                  ? `Updated from ${u.from} ${relative(u.started_at, now)}. `
                  : ''}
            {latest ? (
              <a
                href={`https://github.com/frankievalentine/deku/releases/tag/${latest}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[24px] items-center text-ink underline underline-offset-[3px]"
              >
                Release notes
                <span className="sr-only"> for {latest}</span>
              </a>
            ) : null}
          </>
        }
      >
        {!latest ? (
          <Button
            className="self-start sm:self-end"
            disabled={host.isFetching}
            onClick={() => void host.refetch()}
          >
            Check again
          </Button>
        ) : available && u?.supported ? (
          <ConfirmButton
            size="md"
            variant={failed ? 'secondary' : 'primary'}
            className="self-start sm:self-end"
            label={failed ? `Try ${latest} again` : `Update to ${latest}`}
            confirmLabel="Update and restart Deku"
            disabled={start.isPending}
            onConfirm={() =>
              start.mutate(latest, {
                onSuccess: () => void cache.invalidateQueries({ queryKey: keys.update }),
              })
            }
          />
        ) : null}
      </SettingRow>

      {available && u ? (
        <p className="max-w-prose px-4 py-3 text-[12.5px] text-pretty text-ink-2">
          {u.supported
            ? "Your apps keep running while Deku restarts. The release's signature is checked first, and if the new version does not start, this one is put back."
            : `${u.reason} Rerun the installer on the server to update.`}
        </p>
      ) : null}
    </Panel>
  );
}

function UpdateLog({ lines }: { lines: string[] }) {
  const box = useRef<HTMLPreElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: new lines are the trigger
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines.length]);
  if (lines.length === 0) return null;
  return (
    <pre
      ref={box}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: scrollable regions must be focusable
      tabIndex={0}
      className="rounded-ui mt-3 max-h-[260px] overflow-auto bg-term px-3.5 py-2.5 font-mono text-[12px] leading-[1.65] break-words whitespace-pre-wrap text-term-ink"
    >
      {lines.join('\n')}
    </pre>
  );
}
