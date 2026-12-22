import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Minus, Plus } from 'lucide-react';
import { useState } from 'react';
import { client } from '../api/client';
import { inEnvironment, isInProgress } from '../lib/format';
import { q } from '../lib/queries';
import type { Deployment, ProcessRecord } from '../lib/types';
import { Button, toast } from './ui';

const MAX_REPLICAS = 10;

/**
 * Replica counts being changed for one app. The daemon only starts replicas as part of a deploy,
 * so counts are collected here and applied together by redeploying the running image. Key the
 * component that uses this by app, so one app's draft never reaches another.
 */
export function useScaling(app: string, processes: ProcessRecord[]) {
  const navigate = useNavigate();
  const deployments = useQuery(q.deployments(app));
  const [draft, setDraft] = useState<Record<string, number>>({});

  const list = inEnvironment(deployments.data ?? []);
  const released = list.some((deployment) => deployment.status === 'live');
  const deploying = list.some((deployment) => isInProgress(deployment.status));

  const wanted = (process: ProcessRecord) => draft[process.process_type] ?? process.scale;
  const unsaved = processes.filter((process) => wanted(process) !== process.scale);
  const unapplied = released
    ? processes.filter((process) => wanted(process) !== process.replicas)
    : [];

  const apply = useMutation({
    mutationFn: async (): Promise<Deployment | null> => {
      if (unsaved.length > 0) {
        await client.setScale(
          app,
          Object.fromEntries(unsaved.map((process) => [process.process_type, wanted(process)]))
        );
      }
      return unapplied.length > 0 ? client.startDeploy(app) : null;
    },
    onSuccess: (deployment) => {
      setDraft({});
      if (!deployment) {
        toast('Replica counts saved');
        return;
      }
      toast(`Deploying ${app}`, 'busy');
      void navigate({
        to: '/apps/$app/deploys/$deployId',
        params: { app, deployId: deployment.id },
      });
    },
    onError: (error) => toast(error.message, 'bad'),
  });

  return {
    wanted,
    set: (process: ProcessRecord, count: number) =>
      setDraft((counts) => ({ ...counts, [process.process_type]: count })),
    discard: () => setDraft({}),
    apply: () => apply.mutate(),
    unsaved,
    unapplied,
    busy: deploying || apply.isPending || !deployments.isSuccess,
    deploying,
    applying: apply.isPending,
  };
}

type Scaling = ReturnType<typeof useScaling>;

export function ReplicaStepper({ process, scaling }: { process: ProcessRecord; scaling: Scaling }) {
  const count = scaling.wanted(process);
  const type = process.process_type;
  // Without a web replica nothing answers requests, so taking an app down is left to the CLI.
  const least = type === 'web' ? 1 : 0;
  const button =
    'inline-flex h-[calc(2rem-2px)] w-8 items-center justify-center text-ink-2 hover:bg-sunk disabled:opacity-40 pointer-coarse:h-[calc(2.5rem-2px)] pointer-coarse:w-10';
  return (
    <fieldset className="rounded-ui inline-flex shrink-0 items-center border border-line-2 bg-surface">
      <legend className="sr-only">{type} replicas</legend>
      <button
        type="button"
        aria-label={`Fewer ${type} replicas`}
        disabled={count <= least || scaling.busy}
        onClick={() => scaling.set(process, count - 1)}
        className={button}
      >
        <Minus aria-hidden="true" className="size-3.5" />
      </button>
      <output
        aria-label={`${type} replicas`}
        className={`tabular w-7 text-center font-mono text-[13px] ${
          count === process.scale ? '' : 'font-semibold'
        }`}
      >
        {count}
      </output>
      <button
        type="button"
        aria-label={`More ${type} replicas`}
        disabled={count >= MAX_REPLICAS || scaling.busy}
        onClick={() => scaling.set(process, count + 1)}
        className={button}
      >
        <Plus aria-hidden="true" className="size-3.5" />
      </button>
    </fieldset>
  );
}

/** What changing the counts will do, and the button that does it. Empty when nothing is waiting. */
export function ScalingChanges({ scaling }: { scaling: Scaling }) {
  const { unsaved, unapplied, deploying, busy, applying } = scaling;
  // While a deploy runs its replicas are still starting, so a difference is expected.
  const waiting = !deploying && (unsaved.length > 0 || unapplied.length > 0);
  const redeploys = unapplied.length > 0;
  const changes = redeploys ? unapplied : unsaved;
  return (
    <div role="status">
      {waiting ? (
        <div className="rounded-ui mt-3 flex flex-wrap items-center gap-x-4 gap-y-2.5 border border-line-2 bg-surface px-3.5 py-2.5 text-[13px]">
          <div className="min-w-0 flex-1 basis-[240px]">
            <p className="flex flex-wrap gap-x-4 font-medium">
              {changes.map((process) => (
                <span key={process.process_type}>
                  <span className="font-mono">{process.process_type}</span>{' '}
                  {redeploys ? process.replicas : process.scale} to {scaling.wanted(process)}
                </span>
              ))}
            </p>
            <p className="text-ink-2">
              {redeploys
                ? 'This redeploys the running image. Traffic moves once the new replicas are healthy.'
                : 'The next deploy starts this many replicas.'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={scaling.apply} disabled={busy}>
              {applying ? 'Applying…' : redeploys ? 'Apply and redeploy' : 'Save counts'}
            </Button>
            {unsaved.length > 0 ? (
              <Button size="sm" variant="ghost" onClick={scaling.discard} disabled={busy}>
                Cancel
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
