import { useLocation, useNavigate } from '@tanstack/react-router';
import { Check, Copy, Terminal, X } from 'lucide-react';
import {
  type ComponentProps,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { isInProgress, STATUS_LABEL } from '../lib/format';
import type { App, CheckStatus, Deployment, DeployStatus } from '../lib/types';

export type Tone = 'ok' | 'warn' | 'bad' | 'busy' | 'idle' | 'accent';

const DOT_COLOR: Record<Tone, string> = {
  ok: 'bg-ok text-ok',
  warn: 'bg-warn text-warn',
  bad: 'bg-bad text-bad',
  busy: 'bg-busy text-busy',
  idle: 'bg-ink-3/60 text-ink-3',
  accent: 'bg-accent text-accent',
};

export function Dot({
  tone,
  pulse = false,
  className = '',
}: {
  tone: Tone;
  pulse?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block size-[7px] shrink-0 rounded-full ${DOT_COLOR[tone]} ${pulse ? 'dot-pulse' : ''} ${className}`}
    />
  );
}

export function deployTone(status: DeployStatus): Tone {
  if (status === 'live') return 'ok';
  if (status === 'failed') return 'bad';
  if (status === 'rolled_back') return 'idle';
  return 'busy';
}

export function DeployState({
  status,
  current = true,
}: {
  status: DeployStatus;
  current?: boolean;
}) {
  const superseded = status === 'live' && !current;
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <Dot tone={superseded ? 'idle' : deployTone(status)} pulse={isInProgress(status)} />
      <span className={superseded ? 'text-ink-3' : status === 'failed' ? 'text-bad' : 'text-ink'}>
        {superseded ? 'Superseded' : STATUS_LABEL[status]}
      </span>
    </span>
  );
}

/**
 * What an app is doing, decided in one place so every screen says the same thing. A failed deploy
 * never takes down the release that is serving, so that app is running and needs a look.
 */
export function appHealth({
  app,
  current,
  active,
  latest,
  maintenance = false,
}: {
  app: App;
  current: Deployment | null;
  active: Deployment | null;
  latest: Deployment | null;
  maintenance?: boolean;
}): { tone: Tone; label: string } {
  if (active) return { tone: 'busy', label: 'Deploying' };
  if (maintenance) return { tone: 'warn', label: 'Showing the maintenance page' };
  if (latest?.status === 'failed') {
    return current
      ? { tone: 'warn', label: 'Running, last deploy failed' }
      : { tone: 'bad', label: 'Deploy failed' };
  }
  if (app.status === 'error') return { tone: 'bad', label: 'Error' };
  if (app.status === 'stopped') return { tone: 'idle', label: 'Stopped' };
  return current ? { tone: 'ok', label: 'Running' } : { tone: 'idle', label: 'Not deployed' };
}

/** Whether an app has a release answering requests, including while its next one deploys. */
export function isServing({ app, current }: { app: App; current: Deployment | null }): boolean {
  return current !== null && app.status !== 'stopped';
}

export const CHECK_TONE: Record<CheckStatus, Tone> = { pass: 'ok', warn: 'warn', fail: 'bad' };

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const BUTTON: Record<ButtonVariant, string> = {
  primary:
    'bg-accent-fill text-on-accent hover:brightness-95 border border-transparent font-medium',
  secondary: 'bg-surface text-ink border border-line-2 hover:bg-sunk',
  ghost: 'text-ink-2 hover:text-ink hover:bg-sunk border border-transparent',
  danger: 'bg-surface text-bad border border-line-2 hover:border-bad',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  ...props
}: ComponentProps<'button'> & { variant?: ButtonVariant; size?: 'sm' | 'md' }) {
  const sizing =
    size === 'sm'
      ? 'h-7 px-2.5 text-[12.5px] gap-1.5 pointer-coarse:h-9'
      : 'h-8 px-3 text-[13px] gap-2 pointer-coarse:h-10';
  return (
    <button
      type="button"
      className={`rounded-ui inline-flex shrink-0 items-center justify-center whitespace-nowrap transition-[background-color,border-color,color,scale] duration-150 ease-out enabled:active:scale-[0.96] disabled:pointer-events-none disabled:opacity-50 ${sizing} ${BUTTON[variant]} ${className}`}
      {...props}
    />
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="rounded-ui inline-flex h-[18px] min-w-[18px] items-center justify-center border border-line px-1 font-mono text-[11px] text-ink-3">
      {children}
    </kbd>
  );
}

/** The CLI command that does the same thing as the control next to it. */
export function Cli({
  command,
  plain = false,
  className = '',
}: {
  command: string;
  /** Without its outline, for a place that already sets commands apart. */
  plain?: boolean;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title={`Copy the CLI command: ${command}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(command);
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1500);
        } catch {
          setCopied(false);
        }
      }}
      className={`group rounded-ui inline-flex min-h-[24px] max-w-full min-w-0 items-center gap-2 px-2 py-1 text-left font-mono text-[12px] text-ink-2 hover:text-ink ${
        plain ? '' : 'border border-dashed border-line-2 hover:border-ink-3'
      } ${className}`}
    >
      <Terminal aria-hidden="true" className="size-3 shrink-0 text-ink-3" />
      <span className="min-w-0 truncate">{command}</span>
      {copied ? (
        <Check aria-hidden="true" className="size-3 shrink-0 text-ok" />
      ) : (
        <Copy
          aria-hidden="true"
          className={`size-3 shrink-0 text-ink-3 group-hover:opacity-100 group-focus-visible:opacity-100 pointer-coarse:opacity-100 ${
            plain ? '' : 'opacity-0'
          }`}
        />
      )}
      <span className="sr-only" aria-live="polite">
        {copied ? 'Copied' : ''}
      </span>
    </button>
  );
}

export function Section({
  id,
  title,
  meta,
  actions,
  children,
  className = '',
}: {
  id?: string;
  title: string;
  meta?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section id={id} className={`min-w-0 scroll-mt-28 xl:scroll-mt-20 ${className}`}>
      <header className="mb-2 flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line pb-2">
        <h2 className="section-title text-[13px] font-semibold text-ink">{title}</h2>
        {meta ? <span className="font-mono text-[12px] text-ink-3">{meta}</span> : null}
        {actions ? (
          <div className="ml-auto flex max-w-full min-w-0 items-center gap-2">{actions}</div>
        ) : null}
      </header>
      {children}
    </section>
  );
}

export function Empty({
  title,
  children,
  command,
}: {
  title: string;
  children?: ReactNode;
  command?: string;
}) {
  return (
    <div className="rounded-ui flex flex-col items-start gap-2 border border-dashed border-line-2 px-4 py-5">
      <p className="font-medium text-ink">{title}</p>
      {children ? <p className="max-w-prose text-ink-2">{children}</p> : null}
      {command ? <Cli command={command} /> : null}
    </div>
  );
}

/** The last deploys as a strip of ticks, newest on the right. */
export function DeployStrip({ statuses }: { statuses: DeployStatus[] }) {
  const ordered = statuses.slice(0, 12).reverse();
  return (
    <span
      className="inline-flex h-4 items-end gap-[3px]"
      role="img"
      aria-label={`${ordered.filter((s) => s === 'failed').length} failed of the last ${ordered.length} deploys`}
    >
      {ordered.map((status, index) => (
        <span
          // The strip is positional; the index is the identity.
          // biome-ignore lint/suspicious/noArrayIndexKey: positions, not records
          key={index}
          className={`w-[3px] rounded-[1px] ${
            status === 'failed'
              ? 'h-4 bg-bad'
              : isInProgress(status)
                ? 'h-4 bg-busy dot-pulse'
                : 'h-2.5 bg-ink-3/45'
          }`}
        />
      ))}
    </span>
  );
}

export function Meter({ value, max, tone = 'idle' }: { value: number; max: number; tone?: Tone }) {
  const ratio = Math.min(1, value / max);
  const color = tone === 'warn' ? 'bg-warn' : tone === 'bad' ? 'bg-bad' : 'bg-ink-2';
  return (
    <span className="block h-1 w-full overflow-hidden rounded-full bg-line">
      <span className={`block h-full rounded-full ${color}`} style={{ width: `${ratio * 100}%` }} />
    </span>
  );
}

// ── Toasts ────────────────────────────────────────────────────────────────────

interface Toast {
  id: number;
  tone: Tone;
  text: string;
}

let toasts: Toast[] = [];
let nextToast = 1;
const toastListeners = new Set<() => void>();

export function toast(text: string, tone: Tone = 'ok'): void {
  const entry = { id: nextToast++, tone, text };
  toasts = [...toasts, entry].slice(-3);
  for (const listener of toastListeners) listener();
  // An error stays until it is dismissed: it says what to do next, and reading it takes time.
  if (tone !== 'bad') window.setTimeout(() => dismissToast(entry.id), 4500);
}

function dismissToast(id: number): void {
  toasts = toasts.filter((entry) => entry.id !== id);
  for (const listener of toastListeners) listener();
}

export function Toaster() {
  const list = useSyncExternalStore(
    (listener) => {
      toastListeners.add(listener);
      return () => toastListeners.delete(listener);
    },
    () => toasts
  );
  return (
    <div
      className="pointer-events-none fixed right-4 bottom-4 z-50 flex max-w-[min(440px,calc(100vw-32px))] flex-col items-end gap-2"
      aria-live="polite"
    >
      {list.map((entry) => (
        <div
          key={entry.id}
          className="line-enter rounded-ui pointer-events-auto flex max-w-full items-start gap-2 border border-line-2 bg-surface px-3 py-2 text-[13px] shadow-lg shadow-black/10"
        >
          <Dot tone={entry.tone} className="mt-[6px]" />
          <span className="min-w-0 break-words">{entry.text}</span>
          {entry.tone === 'bad' ? (
            <button
              type="button"
              aria-label="Dismiss message"
              onClick={() => dismissToast(entry.id)}
              className="rounded-ui -my-0.5 -mr-1.5 inline-flex size-6 shrink-0 items-center justify-center text-ink-3 hover:bg-sunk hover:text-ink"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

// ── Forms ─────────────────────────────────────────────────────────────────────

const FIELD =
  'rounded-ui h-8 max-w-full min-w-0 border border-line-2 bg-surface px-2.5 text-[13px] text-ink placeholder:text-ink-3 disabled:opacity-60 pointer-coarse:h-10';

export function Input({
  className = '',
  mono = false,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { mono?: boolean }) {
  return (
    <input
      spellCheck={false}
      className={`${FIELD} ${mono ? 'font-mono text-[12.5px]' : ''} ${className}`}
      {...props}
    />
  );
}

export function Select({
  className = '',
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={`${FIELD} pr-8 ${className}`} {...props}>
      {children}
    </select>
  );
}

/** A labeled control. The label stays visible; the hint says what a good value looks like. */
export function Field({
  label,
  hint,
  error,
  className = '',
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  className?: string;
  children: ReactNode;
}) {
  return (
    // The control arrives as children, so the wrapping label is associated with it implicitly.
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is passed in as children
    <label className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
      <span className="text-[12.5px] leading-[18px] font-medium text-ink">{label}</span>
      {children}
      {error ? (
        <span role="alert" className="text-[12px] text-bad">
          {error}
        </span>
      ) : hint ? (
        <span className="text-[12px] text-ink-3">{hint}</span>
      ) : null}
    </label>
  );
}

/**
 * A button for something that is hard to undo. The first press swaps it for the consequence and a
 * way out. Nothing happens on a timer; Escape, Cancel or moving on backs out.
 */
export function ConfirmButton({
  label,
  confirmLabel,
  onConfirm,
  disabled,
  size = 'sm',
  variant = 'ghost',
  className = '',
  ariaLabel,
}: {
  label: ReactNode;
  confirmLabel: string;
  onConfirm: () => void;
  disabled?: boolean;
  size?: 'sm' | 'md';
  variant?: 'ghost' | 'secondary' | 'primary';
  className?: string;
  ariaLabel?: string;
}) {
  const [armed, setArmed] = useState(false);
  const wrapper = useRef<HTMLFieldSetElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const backedOut = useRef(false);

  // Focus follows the swap, and lands on Cancel so a second Enter does nothing by accident.
  useEffect(() => {
    if (armed) wrapper.current?.querySelector<HTMLButtonElement>('[data-cancel]')?.focus();
    else if (backedOut.current) trigger.current?.focus();
    backedOut.current = false;
  }, [armed]);

  const cancel = () => {
    backedOut.current = true;
    setArmed(false);
  };

  if (!armed) {
    return (
      <Button
        ref={trigger}
        size={size}
        variant={variant}
        className={className}
        disabled={disabled}
        aria-label={ariaLabel}
        onClick={() => setArmed(true)}
      >
        {label}
      </Button>
    );
  }
  return (
    <fieldset
      ref={wrapper}
      className={`flex min-w-0 flex-wrap items-center gap-1.5 ${className}`}
      onKeyDown={(event) => {
        if (event.key === 'Escape') cancel();
      }}
      // Safari does not focus a pressed button, so the press must not count as moving away.
      onMouseDown={(event) => event.preventDefault()}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setArmed(false);
      }}
    >
      <legend className="sr-only">Confirm</legend>
      <Button
        size={size}
        variant="danger"
        disabled={disabled}
        onClick={() => {
          setArmed(false);
          onConfirm();
        }}
      >
        {confirmLabel}
      </Button>
      <Button size={size} variant="ghost" data-cancel="" onClick={cancel}>
        Cancel
      </Button>
    </fieldset>
  );
}

/** Destroying something for good: its name has to be typed first. */
export function DestroyForm({
  name,
  action,
  command,
  pending,
  onDestroy,
  children,
}: {
  name: string;
  action: string;
  command: string;
  pending: boolean;
  onDestroy: () => void;
  children: ReactNode;
}) {
  const [typed, setTyped] = useState('');
  return (
    <form
      className="rounded-ui flex flex-col gap-3 border border-bad/35 bg-surface p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (typed === name) onDestroy();
      }}
    >
      <p className="max-w-[620px] text-[13px] text-ink-2">{children}</p>
      <div className="flex flex-wrap items-end gap-2">
        <Field label={`Type ${name} to confirm`} className="w-[240px]">
          <Input
            mono
            autoComplete="off"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </Field>
        <Button type="submit" variant="danger" disabled={typed !== name || pending}>
          {pending ? 'Destroying…' : action}
        </Button>
      </div>
      <Cli plain className="-ml-2 self-start" command={command} />
    </form>
  );
}

/** A request that failed, with a way to try it again. */
export function LoadError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="rounded-ui flex flex-wrap items-center gap-3 border border-bad/35 bg-bad/[0.06] px-3.5 py-2.5"
    >
      <span className="min-w-0 flex-1 basis-[220px]">
        Could not load {what}. Check that dekud is running on the server.
      </span>
      <Button size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

/** Names the browser tab after the page, most specific part first. */
export function useTitle(...parts: Array<string | undefined>): void {
  const title = [...parts.filter(Boolean), 'Deku'].join(' · ');
  useEffect(() => {
    document.title = title;
  }, [title]);
}

/** One row of a settings list: content on the left, actions on the right. */
export function Row({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-line py-2.5 last:border-b-0">
      {/* The basis makes the actions wrap below on a phone before the content is squeezed. */}
      <div className="min-w-0 flex-1 basis-[180px] break-words">{children}</div>
      {actions ? (
        <div className="flex max-w-full flex-wrap items-center gap-1 pointer-coarse:gap-2">
          {actions}
        </div>
      ) : null}
    </li>
  );
}

/** The section being read: the last one whose heading has passed the top of the page. */
function useCurrentSection(items: Array<[string, string]>): string {
  const [current, setCurrent] = useState(items[0][0]);
  const hash = useLocation({ select: (location) => location.hash });
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new hash can change the answer
  useEffect(() => {
    const update = () => {
      let found = items[0][0];
      for (const [id] of items) {
        const top = document.getElementById(id)?.getBoundingClientRect().top;
        if (top !== undefined && top < 180) found = id;
      }
      // The last sections may be too short to ever reach the top.
      const { scrollHeight, clientHeight, scrollTop } = document.documentElement;
      if (scrollHeight - clientHeight - scrollTop < 4) {
        // One of them was asked for by name; otherwise the reader has reached the last.
        const asked = items.find(([id]) => `#${id}` === window.location.hash);
        if (asked) found = asked[0];
        else if (scrollTop > 0) found = items[items.length - 1][0];
      }
      setCurrent(found);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [items, hash]);
  return current;
}

export interface SectionGroup {
  label: string;
  items: Array<[string, string]>;
}

function JumpLink({ id, label, current }: { id: string; label: string; current: boolean }) {
  return (
    <li>
      {/* A plain anchor: the router's link marks every link to this page as the current one. */}
      <a
        href={`#${id}`}
        // Going to the section already in the address changes nothing, so scroll there as well.
        onClick={() => document.getElementById(id)?.scrollIntoView()}
        aria-current={current ? 'true' : undefined}
        className={`rounded-ui block px-2.5 py-1 text-[13px] hover:bg-sunk hover:text-ink ${
          current ? 'bg-sunk font-medium text-ink' : 'text-ink-2'
        }`}
      >
        {label}
      </a>
    </li>
  );
}

/**
 * A jump list for long settings pages; stays in view beside the sections on wide screens. It lists
 * every group, while `items` are the sections on the page now.
 */
export function SectionNav({
  items,
  groups,
}: {
  items: Array<[string, string]>;
  groups: SectionGroup[];
}) {
  const current = useCurrentSection(items);
  return (
    <nav aria-label="Sections" className="hidden xl:block">
      <div className="sticky top-20 flex flex-col gap-5">
        {groups.map((group) => (
          <div key={group.label}>
            <p className="mb-1.5 px-2.5 font-mono text-[11px] tracking-[0.08em] text-ink-3 uppercase">
              {group.label}
            </p>
            <ul className="flex flex-col gap-px">
              {group.items.map(([id, label]) => (
                <JumpLink key={id} id={id} label={label} current={id === current} />
              ))}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  );
}

/** The same jump list where there is no room beside the sections: a picker that stays on top. */
export function SectionJump({
  items,
  groups,
}: {
  items: Array<[string, string]>;
  groups: SectionGroup[];
}) {
  const current = useCurrentSection(items);
  const navigate = useNavigate();
  const id = useId();
  return (
    <div className="sticky top-12 z-10 -mx-4 mb-6 border-b border-line bg-bg px-4 py-2 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8 xl:hidden">
      <div className="flex items-center gap-3">
        <label htmlFor={id} className="shrink-0 text-[12.5px] text-ink-3">
          Section
        </label>
        <Select
          id={id}
          value={current}
          onChange={(event) => {
            const section = event.target.value;
            document.getElementById(section)?.scrollIntoView();
            void navigate({ to: '.', hash: section });
          }}
          className="w-full sm:w-[260px]"
        >
          {groups.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.items.map(([section, label]) => (
                <option key={section} value={section}>
                  {label}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      </div>
    </div>
  );
}
