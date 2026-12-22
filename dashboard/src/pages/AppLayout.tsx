import { useQuery } from '@tanstack/react-query';
import { Link, Outlet, useParams, useRouterState } from '@tanstack/react-router';
import { ArrowUpRight, ChevronRight, Rocket, Undo2 } from 'lucide-react';
import { ApiError } from '../api/http';
import { DeployProgress } from '../components/DeployProgress';
import { appHealth, Button, ConfirmButton, Dot, LoadError, useTitle } from '../components/ui';
import { useDeployActions } from '../lib/actions';
import { inEnvironment, isInProgress, rollbackTarget, shortSha, useNow } from '../lib/format';
import { q } from '../lib/queries';

const TABS = [
  { to: '/apps/$app', label: 'Overview', exact: true },
  { to: '/apps/$app/deploys', label: 'Deploys', exact: false },
  { to: '/apps/$app/logs', label: 'Logs', exact: false },
  { to: '/apps/$app/config', label: 'Config', exact: false },
  { to: '/apps/$app/settings', label: 'Settings', exact: false },
] as const;

export function AppLayout() {
  const { app } = useParams({ from: '/apps/$app' });
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const detail = useQuery(q.app(app));
  const deployments = useQuery(q.deployments(app));
  const { deploy, rollback } = useDeployActions(app);
  const now = useNow(1000);

  const tab = TABS.find(
    (entry) => !entry.exact && pathname.startsWith(entry.to.replace('$app', app))
  );
  useTitle(tab?.label, app);

  if (detail.isPending) return <AppSkeleton app={app} />;
  if (detail.isError && !(detail.error instanceof ApiError && detail.error.status === 404)) {
    return <LoadError what={app} onRetry={() => void detail.refetch()} />;
  }
  if (detail.isError) {
    return (
      <div className="mx-auto max-w-[1280px] py-16">
        <h1 className="font-display text-[22px]">No app named {app}</h1>
        <p className="mt-2 text-ink-2">
          It may have been destroyed.{' '}
          <Link to="/" className="underline">
            Back to apps
          </Link>
        </p>
      </div>
    );
  }

  const list = inEnvironment(deployments.data ?? []);
  const active = list.find((deployment) => isInProgress(deployment.status)) ?? null;
  const current = list.find((deployment) => deployment.status === 'live') ?? null;
  const previous = rollbackTarget(list);
  const domain = detail.data.domains[0];
  const health = appHealth({
    app: detail.data.app,
    current,
    active,
    latest: list[0] ?? null,
    maintenance: detail.data.maintenance,
  });

  return (
    <div className="mx-auto max-w-[1280px]">
      <nav
        aria-label="Breadcrumb"
        className="mb-2 flex items-center gap-1 text-[12.5px] text-ink-3"
      >
        <Link to="/" className="inline-flex min-h-[24px] items-center hover:text-ink">
          Apps
        </Link>
        <ChevronRight aria-hidden="true" className="size-3 shrink-0" />
        <span className="min-w-0 truncate font-mono text-ink-2">{app}</span>
      </nav>

      <header className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="min-w-0">
          <h1 className="font-display text-[28px] break-words leading-tight">{app}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-ink-2">
            {deployments.isSuccess ? (
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <Dot tone={health.tone} pulse={Boolean(active)} />
                {health.label}
              </span>
            ) : null}
            {domain ? (
              <a
                href={`${domain.tls === 'active' ? 'https' : 'http'}://${domain.hostname}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[24px] min-w-0 items-center gap-1 hover:text-ink"
              >
                <span className="min-w-0 break-all">{domain.hostname}</span>
                <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0" />
              </a>
            ) : null}
          </div>
        </div>

        {/* On a phone the two actions share the width, so both are easy to hit. */}
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:[&>*]:flex-1 max-sm:[&>fieldset]:basis-full sm:ml-auto">
          {previous && current ? (
            <ConfirmButton
              size="md"
              variant="secondary"
              disabled={Boolean(active) || rollback.isPending}
              label={
                <>
                  <Undo2 aria-hidden="true" className="size-4" />
                  Roll back
                </>
              }
              confirmLabel={`Put ${shortSha(previous.id)} back in place of ${shortSha(current.id)}`}
              onConfirm={() => rollback.mutate(previous.id)}
            />
          ) : null}
          {current ? (
            <Button
              variant="primary"
              onClick={() => deploy.mutate(undefined)}
              disabled={Boolean(active) || deploy.isPending}
              title="Start new containers from the image that is serving"
            >
              <Rocket aria-hidden="true" className="size-4" />
              Redeploy
            </Button>
          ) : null}
        </div>
      </header>

      {active && !pathname.endsWith(`/deploys/${active.id}`) ? (
        <Link
          to="/apps/$app/deploys/$deployId"
          params={{ app, deployId: active.id }}
          className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-ui border border-busy/40 bg-surface px-3.5 py-2.5 hover:border-busy"
        >
          <span className="text-[13px]">
            Deploy <span className="font-mono">{shortSha(active.id)}</span> in progress
          </span>
          <span className="min-w-[200px] flex-1">
            <DeployProgress deployment={active} now={now} compact />
          </span>
          <span className="text-[12.5px] text-ink-3">Watch</span>
        </Link>
      ) : null}

      <nav
        aria-label="App sections"
        className="scroll-row mt-5 -mb-px flex border-b border-line max-sm:justify-between sm:gap-1"
      >
        {TABS.map((tab) => (
          <Link
            key={tab.to}
            to={tab.to}
            params={{ app }}
            activeOptions={{ exact: tab.exact, includeSearch: false }}
            className="relative -mb-px border-b-2 border-transparent px-1.5 pt-1 pb-2.5 sm:px-3 text-[13px] whitespace-nowrap text-ink-2 hover:text-ink data-[status=active]:border-accent data-[status=active]:font-medium data-[status=active]:text-ink"
          >
            {tab.label}
          </Link>
        ))}
      </nav>

      <div className="pt-6">
        <Outlet />
      </div>
    </div>
  );
}

function AppSkeleton({ app }: { app: string }) {
  return (
    <div className="mx-auto max-w-[1280px]" role="status">
      <p className="pt-7 text-ink-3">Loading {app}</p>
      <span className="mt-20 block h-4 w-40 rounded bg-line" />
      <span className="mt-4 block h-24 rounded bg-line/60" />
    </div>
  );
}
