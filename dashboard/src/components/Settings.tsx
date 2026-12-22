import { ArrowRight, Plus } from 'lucide-react';
import { type InputHTMLAttributes, type ReactNode, useEffect, useRef, useState } from 'react';
import { Button, Cli, type SectionGroup, SectionJump, SectionNav } from './ui';

/** Every settings page: the section list beside the sections, or a picker above them. */
export function SettingsLayout({
  items,
  groups,
  children,
}: {
  items: Array<[string, string]>;
  groups: SectionGroup[];
  children: ReactNode;
}) {
  // Where a page shows one group at a time, the end of one is not the end of the settings.
  const shown = groups.findIndex((group) => group.items === items);
  const next = shown === -1 ? undefined : groups[shown + 1];
  return (
    <div className="grid xl:grid-cols-[168px_minmax(0,1fr)] xl:gap-12">
      {shown === -1 ? null : (
        <nav aria-label="Setting groups" className="mb-3 flex gap-1 xl:hidden">
          {groups.map((group, index) => (
            <a
              key={group.label}
              href={`#${group.items[0][0]}`}
              aria-current={index === shown ? 'true' : undefined}
              className={`rounded-ui px-3 py-1.5 text-[13px] pointer-coarse:py-2.5 ${
                index === shown ? 'bg-sunk font-medium text-ink' : 'text-ink-2 hover:text-ink'
              }`}
            >
              {group.label}
            </a>
          ))}
        </nav>
      )}
      <SectionJump items={items} groups={groups} />
      <SectionNav items={items} groups={groups} />
      <div className="flex max-w-[860px] min-w-0 flex-col gap-11">
        {children}
        {next ? (
          <a
            href={`#${next.items[0][0]}`}
            className="rounded-ui flex items-center justify-between gap-4 border border-line px-4 py-3 text-[13px] hover:border-line-2 hover:bg-surface xl:hidden"
          >
            <span className="min-w-0">
              <span className="block font-medium">Next: {next.label}</span>
              <span className="block text-[12.5px] text-ink-2">
                {next.items.map(([, label]) => label).join(', ')}
              </span>
            </span>
            <ArrowRight aria-hidden="true" className="size-4 shrink-0 text-ink-3" />
          </a>
        ) : null}
      </div>
    </div>
  );
}

/** One setting: what it is above, and a panel holding its current state and its controls. */
export function SettingsSection({
  id,
  title,
  description,
  children,
}: {
  id: string;
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className="min-w-0 scroll-mt-32 xl:scroll-mt-20">
      <h2 className="text-[15px] leading-5 font-semibold text-ink">{title}</h2>
      {description ? (
        <p className="mt-1 max-w-[620px] text-[13px] text-pretty text-ink-2">{description}</p>
      ) : null}
      <div className="mt-3.5 flex flex-col gap-4">{children}</div>
    </section>
  );
}

/** The frame around a setting. The CLI command for it is always in the same place, at the foot. */
export function Panel({
  title,
  description,
  commands = [],
  children,
}: {
  title?: string;
  description?: ReactNode;
  commands?: string[];
  children: ReactNode;
}) {
  return (
    <div className="rounded-ui overflow-clip border border-line bg-surface">
      {title ? (
        <div className="border-b border-line px-4 py-3">
          <h3 className="text-[13px] font-semibold">{title}</h3>
          {description ? (
            <p className="mt-0.5 max-w-[620px] text-[12.5px] text-pretty text-ink-2">
              {description}
            </p>
          ) : null}
        </div>
      ) : null}
      <div className="divide-y divide-line">{children}</div>
      {commands.length > 0 ? (
        <div className="flex flex-col items-start border-t border-line bg-sunk/60 px-2 py-1">
          {commands.map((command) => (
            <Cli key={command} plain command={command} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** Stands in for a panel's contents until they arrive. */
export function PanelLoading({ what }: { what: string }) {
  return (
    <p role="status" className="px-4 py-3.5 text-[13px] text-ink-3">
      Loading {what}…
    </p>
  );
}

/** The things a panel lists. Says so when there are none. */
export function PanelList({ empty, children }: { empty: string; children: ReactNode[] }) {
  if (children.length === 0) return <p className="px-4 py-3.5 text-[13px] text-ink-2">{empty}</p>;
  return <ul className="divide-y divide-line">{children}</ul>;
}

export function PanelItem({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <li className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
      {/* The basis makes the actions wrap below on a phone before the content is squeezed. */}
      <div className="min-w-0 flex-1 basis-[180px] break-words">{children}</div>
      {actions ? (
        <div className="-mr-2 flex max-w-full flex-wrap items-center gap-1 pointer-coarse:gap-2">
          {actions}
        </div>
      ) : null}
    </li>
  );
}

/** One setting on a line: its name and what it does on the left, its control on the right. */
export function SettingRow({
  label,
  hint,
  children,
  as: Wrapper = 'label',
  compact = false,
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  /** A `div` where the control is a button or plain text, which a label must not wrap. */
  as?: 'label' | 'div';
  /** For a control small enough to stay beside its name on a phone. */
  compact?: boolean;
}) {
  return (
    <Wrapper
      className={`grid items-center gap-x-8 gap-y-2.5 px-4 py-3 ${
        compact
          ? 'cursor-pointer grid-cols-[minmax(0,1fr)_auto]'
          : 'sm:grid-cols-[minmax(0,1fr)_minmax(0,320px)]'
      }`}
    >
      <span className="min-w-0">
        <span className="block text-[13px] font-medium">{label}</span>
        {hint ? (
          <span className="mt-0.5 block text-[12.5px] text-pretty text-ink-2">{hint}</span>
        ) : null}
      </span>
      {children ? <span className="flex min-w-0 flex-col sm:items-end">{children}</span> : null}
    </Wrapper>
  );
}

/** Saves what the panel holds. Quiet until something has changed. */
export function PanelActions({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-2.5">{children}</div>
  );
}

/** A setting that applies as soon as it is flipped. */
export function Switch({
  checked,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { checked: boolean }) {
  return (
    <input
      type="checkbox"
      role="switch"
      checked={checked}
      aria-checked={checked}
      className="switch"
      {...props}
    />
  );
}

/**
 * The last line of a panel. It names what can be added, and opens into the form for it, so a page
 * shows what is set up before it shows how to set up more.
 */
export function AddForm({
  label,
  submit,
  ready,
  pending,
  onSubmit,
  children,
}: {
  label: string;
  submit: string;
  ready: boolean;
  pending: boolean;
  /** Call `done` once it has worked; the form closes and the new entry is in the list above. */
  onSubmit: (done: () => void) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  // Focus follows: into the first field on opening, back to the button on closing.
  useEffect(() => {
    if (open) form.current?.querySelector<HTMLElement>('input, select')?.focus();
    else if (wasOpen.current) trigger.current?.focus();
    wasOpen.current = open;
  }, [open]);

  if (!open) {
    return (
      <div className="px-2 py-1.5">
        <Button ref={trigger} size="sm" variant="ghost" onClick={() => setOpen(true)}>
          <Plus aria-hidden="true" className="size-3.5" />
          {label}
        </Button>
      </div>
    );
  }
  return (
    <form
      ref={form}
      aria-label={label}
      className="flex flex-col gap-4 px-4 py-4"
      onKeyDown={(event) => {
        if (event.key === 'Escape') setOpen(false);
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !pending) onSubmit(() => setOpen(false));
      }}
    >
      {children}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={!ready || pending}>
          {submit}
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
