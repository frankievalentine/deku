import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Outlet, useRouterState } from '@tanstack/react-router';
import {
  Boxes,
  Database,
  Menu,
  Monitor,
  Moon,
  Search,
  Server,
  Settings,
  Sun,
  Unplug,
  X,
} from 'lucide-react';
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { client } from '../api/client';
import { SIGNED_OUT_EVENT } from '../api/http';
import { setPrefs, type ThemeMode, usePrefs } from '../lib/prefs';
import { q, useHostEvents } from '../lib/queries';
import { CommandPalette, openPalette } from './CommandPalette';
import { SignIn } from './SignIn';
import { appHealth, Dot, Kbd, Toaster } from './ui';

export function Shell() {
  const session = useQuery({ queryKey: ['session'], queryFn: client.session, retry: false });
  const cache = useQueryClient();

  // Any request that finds the session gone sends the browser back here.
  useEffect(() => {
    const signedOut = () => cache.setQueryData(['session'], null);
    window.addEventListener(SIGNED_OUT_EVENT, signedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, signedOut);
  }, [cache]);

  if (session.isPending) return <div className="min-h-dvh bg-bg" />;
  if (!session.data) {
    return (
      <SignIn
        onSignedIn={() => {
          cache.clear();
          void session.refetch();
        }}
      />
    );
  }
  return <SignedInShell />;
}

function SignedInShell() {
  useHostEvents();
  const [menuOpen, setMenuOpen] = useState(false);
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  const main = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const shownPath = useRef(pathname);

  // A navigation closes the mobile menu and moves focus to the new page, so a keyboard or screen
  // reader user carries on from there instead of from a link that is gone.
  useEffect(() => {
    if (shownPath.current === pathname) return;
    shownPath.current = pathname;
    setMenuOpen(false);
    main.current?.focus({ preventScroll: true });
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMenuOpen(false);
      menuButton.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  return (
    <div className="min-h-dvh bg-bg text-ink lg:grid lg:grid-cols-[232px_minmax(0,1fr)]">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-surface focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-[264px] max-w-[85vw] border-r border-line bg-bg transition-[translate,visibility] duration-200 ease-out motion-reduce:transition-none lg:visible lg:sticky lg:top-0 lg:z-auto lg:h-dvh lg:w-auto lg:max-w-none lg:translate-x-0 ${
          menuOpen ? 'visible translate-x-0 shadow-2xl' : 'invisible -translate-x-full'
        }`}
      >
        <Sidebar onClose={() => setMenuOpen(false)} />
      </aside>
      {menuOpen ? (
        <button
          type="button"
          aria-label="Close menu"
          className="fixed inset-0 z-30 bg-black/30 lg:hidden"
          onClick={() => setMenuOpen(false)}
        />
      ) : null}

      <div className="flex min-w-0 flex-col">
        <TopBar menuButton={menuButton} menuOpen={menuOpen} onMenu={() => setMenuOpen(true)} />
        <Disconnected />
        <main
          id="main"
          ref={main}
          tabIndex={-1}
          className="min-w-0 flex-1 px-4 pt-5 pb-16 outline-none sm:px-6 lg:px-8"
        >
          <Outlet />
        </main>
      </div>
      <CommandPalette />
      <Toaster />
    </div>
  );
}

/** Shown once updates have been down long enough not to be a reload or a page switch. */
function Disconnected() {
  const live = useSyncExternalStore(client.watchLive, client.isLive);
  const updating = useQuery(q.update()).data?.state === 'running';
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (live) {
      setShown(false);
      return;
    }
    const timer = window.setTimeout(() => setShown(document.visibilityState === 'visible'), 4000);
    return () => window.clearTimeout(timer);
  }, [live]);
  return (
    <div role="status">
      {shown ? (
        <p className="flex items-start gap-2.5 border-b border-warn/40 bg-warn/[0.1] px-4 py-2.5 text-[13px] sm:px-6 lg:px-8">
          <Unplug aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warn-ink" />
          <span>
            <strong className="font-semibold">
              {updating
                ? 'Deku is restarting to finish its update.'
                : 'Lost the connection to dekud.'}
            </strong>{' '}
            This page may be out of date. It reconnects by itself; your apps keep running either
            way.
          </span>
        </p>
      ) : null}
    </div>
  );
}

function Wordmark() {
  return (
    <Link
      to="/"
      className="font-display inline-flex min-h-[24px] items-baseline text-[21px] leading-none text-ink lowercase"
    >
      deku
      <span
        aria-hidden="true"
        className="ml-[2px] inline-block size-[6px] rounded-full bg-accent"
      />
    </Link>
  );
}

function NavItem({
  to,
  icon,
  label,
  shortcut,
  badge,
}: {
  to: '/' | '/services' | '/host' | '/settings';
  icon: ReactNode;
  label: string;
  shortcut: string;
  badge?: ReactNode;
}) {
  return (
    <Link
      to={to}
      activeOptions={{ exact: to === '/', includeSearch: false }}
      className="rounded-ui group flex h-8 items-center gap-2.5 px-2 pointer-coarse:h-10 text-[13px] text-ink-2 hover:bg-sunk hover:text-ink data-[status=active]:bg-sunk data-[status=active]:font-medium data-[status=active]:text-ink"
    >
      <span className="text-ink-3 group-data-[status=active]:text-ink">{icon}</span>
      <span className="flex-1">{label}</span>
      {badge}
      <span className="hidden group-hover:inline-flex">
        <Kbd>{shortcut}</Kbd>
      </span>
    </Link>
  );
}

function Sidebar({ onClose }: { onClose: () => void }) {
  const apps = useQuery(q.apps());
  const checks = useQuery(q.checks());
  const host = useQuery(q.host());
  const live = useSyncExternalStore(client.watchLive, client.isLive);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const attention = (checks.data ?? []).filter((check) => check.status !== 'pass').length;
  const failing = (checks.data ?? []).some((check) => check.status === 'fail');

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-12 items-center justify-between border-b border-line px-4">
        <Wordmark />
        <button
          type="button"
          aria-label="Close menu"
          className="rounded-ui -mr-2.5 inline-flex size-9 items-center justify-center text-ink-3 hover:bg-sunk lg:hidden"
          onClick={onClose}
        >
          <X className="size-4" />
        </button>
      </div>

      <nav aria-label="Primary" className="flex flex-col gap-px p-2">
        <NavItem to="/" icon={<Boxes className="size-4" />} label="Apps" shortcut="G A" />
        <NavItem
          to="/services"
          icon={<Database className="size-4" />}
          label="Services"
          shortcut="G S"
        />
        <NavItem
          to="/host"
          icon={<Server className="size-4" />}
          label="Host"
          shortcut="G H"
          badge={
            attention > 0 ? (
              <span className={`font-mono text-[12px] ${failing ? 'text-bad' : 'text-warn-ink'}`}>
                {attention}
                <span className="sr-only"> checks need attention</span>
              </span>
            ) : null
          }
        />
        <NavItem
          to="/settings"
          icon={<Settings className="size-4" />}
          label="Settings"
          shortcut="G ,"
        />
      </nav>

      <div className="mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain px-2">
        <p className="px-2 pb-1 font-mono text-[11px] tracking-[0.08em] text-ink-3 uppercase">
          Apps
        </p>
        <ul className="flex flex-col gap-px">
          {(apps.data ?? []).map((entry) => {
            const path = `/apps/${entry.app.name}`;
            const active = pathname === path || pathname.startsWith(`${path}/`);
            const health = appHealth(entry);
            return (
              <li key={entry.app.id}>
                <Link
                  to="/apps/$app"
                  params={{ app: entry.app.name }}
                  aria-current={active ? 'page' : undefined}
                  className={`rounded-ui flex h-7 items-center gap-2.5 px-2 text-[13px] hover:bg-sunk pointer-coarse:h-10 ${
                    active ? 'bg-sunk text-ink' : 'text-ink-2'
                  }`}
                >
                  <Dot tone={health.tone} pulse={Boolean(entry.active)} />
                  <span className="truncate font-mono text-[12.5px]">{entry.app.name}</span>
                  <span className="sr-only">{health.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="border-t border-line px-4 py-3 text-[12px]">
        <div className="flex items-center gap-2">
          <Dot tone={live ? 'ok' : 'idle'} pulse={live} />
          <span className="min-w-0 truncate text-ink">{host.data?.hostname ?? 'Connecting'}</span>
          <span className="ml-auto font-mono text-[12px] text-ink-3">{host.data?.version}</span>
        </div>
        {host.data?.update_available ? (
          <Link
            to="/settings"
            hash="version"
            className="mt-1 inline-flex min-h-[24px] items-center gap-1.5 text-accent-ink underline underline-offset-[3px] pointer-coarse:min-h-10"
          >
            Update to {host.data.latest_version}
          </Link>
        ) : null}
        <p className="mt-1 text-ink-3">{live ? 'Live updates on' : 'Reconnecting to the daemon'}</p>
      </div>
    </div>
  );
}

const THEME_NEXT: Record<ThemeMode, ThemeMode> = { system: 'light', light: 'dark', dark: 'system' };
const THEME_ICON: Record<ThemeMode, ReactNode> = {
  system: <Monitor className="size-4" />,
  light: <Sun className="size-4" />,
  dark: <Moon className="size-4" />,
};

function TopBar({
  menuButton,
  menuOpen,
  onMenu,
}: {
  menuButton: RefObject<HTMLButtonElement | null>;
  menuOpen: boolean;
  onMenu: () => void;
}) {
  const prefs = usePrefs();
  return (
    <header className="sticky top-0 z-20 flex h-12 items-center gap-3 border-b border-line bg-bg/85 px-4 backdrop-blur sm:px-6 lg:px-8">
      <button
        type="button"
        ref={menuButton}
        aria-label="Open menu"
        aria-expanded={menuOpen}
        className="rounded-ui -mx-2 inline-flex size-9 shrink-0 items-center justify-center text-ink-2 hover:bg-sunk lg:hidden"
        onClick={onMenu}
      >
        <Menu className="size-5" />
      </button>
      <button
        type="button"
        onClick={openPalette}
        className="rounded-ui flex h-8 w-full max-w-[420px] min-w-0 items-center gap-2 border border-line bg-surface px-2.5 text-left text-[13px] text-ink-3 hover:border-line-2"
      >
        <Search className="size-4" />
        <span className="min-w-0 flex-1 truncate">Jump to an app, or run a command</span>
        <span className="hidden gap-0.5 sm:inline-flex">
          <Kbd>⌘</Kbd>
          <Kbd>K</Kbd>
        </span>
      </button>

      <div className="ml-auto flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => setPrefs({ theme: THEME_NEXT[prefs.theme] })}
          aria-label={`Theme: ${prefs.theme}. Switch to ${THEME_NEXT[prefs.theme]}`}
          title={`Theme: ${prefs.theme}`}
          className="rounded-ui inline-flex size-8 items-center justify-center text-ink-2 hover:bg-sunk hover:text-ink"
        >
          {THEME_ICON[prefs.theme]}
        </button>
      </div>
    </header>
  );
}
