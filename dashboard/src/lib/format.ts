import { useEffect, useState } from 'react';
import type { Deployment, DeployStatus } from './types';

const UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

/** "3h ago", "just now": compact enough for a dense row. */
export function relative(iso: string, now = Date.now()): string {
  const delta = now - new Date(iso).getTime();
  if (delta < 45_000) return 'just now';
  for (const [unit, size] of UNITS) {
    if (delta >= size) {
      const value = Math.floor(delta / size);
      const suffix = unit === 'day' ? 'd' : unit === 'hour' ? 'h' : 'm';
      return `${value}${suffix} ago`;
    }
  }
  return 'just now';
}

export function absolute(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', { hour12: false });
}

export function duration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`;
}

export function bytes(count: number): string {
  const megabytes = count / 1_048_576;
  if (megabytes < 10) return `${megabytes.toFixed(1)} MB`;
  return megabytes < 1024 ? `${Math.round(megabytes)} MB` : `${(megabytes / 1024).toFixed(1)} GB`;
}

export function deployDuration(deployment: Deployment, now = Date.now()): string {
  // The daemon moves a deploy's finish time when it is rolled back, so go by when it went live.
  const wentLive = deployment.steps.live?.started_at;
  if (deployment.status === 'rolled_back' && !wentLive) return '';
  const finished = deployment.status === 'rolled_back' ? wentLive : deployment.finished_at;
  const end = finished ? new Date(finished).getTime() : now;
  return duration(end - new Date(deployment.created_at).getTime());
}

export function uptime(seconds: number): string {
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3600);
  return days > 0 ? `${days}d ${hours}h` : `${hours}h`;
}

/** Re-renders the caller on an interval so relative times and running timers stay current. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

const IN_PROGRESS: DeployStatus[] = [
  'pending',
  'building',
  'built',
  'deploying',
  'health_checking',
];

export function isInProgress(status: DeployStatus): boolean {
  return IN_PROGRESS.includes(status);
}

/** The deploys of one environment. Production is what the app's own pages describe. */
export function inEnvironment(deployments: Deployment[], slug = 'production'): Deployment[] {
  return deployments.filter((deployment) => deployment.environment === slug);
}

/**
 * The release a rollback returns to: the newest live deploy before the current one that runs a
 * different image. A redeploy or an earlier rollback leaves entries that would change nothing.
 */
export function rollbackTarget(deployments: Deployment[]): Deployment | null {
  const [current, ...earlier] = deployments.filter((deployment) => deployment.status === 'live');
  return (
    earlier.find(
      (deployment) => deployment.image_tag !== null && deployment.image_tag !== current?.image_tag
    ) ?? null
  );
}

export const STATUS_LABEL: Record<DeployStatus, string> = {
  pending: 'Queued',
  building: 'Building',
  built: 'Built',
  deploying: 'Releasing',
  health_checking: 'Health checking',
  live: 'Live',
  failed: 'Failed',
  rolled_back: 'Rolled back',
};

export function shortSha(id: string): string {
  return id.slice(0, 7);
}
