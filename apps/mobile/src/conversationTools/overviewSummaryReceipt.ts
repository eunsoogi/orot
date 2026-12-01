import type { HealthContextWindow } from '../healthEvidence/healthContext/types';

export const overviewSummaryView = 'overview_health_summary';

export type MountedOverviewSummary = Readonly<{
  mountedSession: number;
  lease: Readonly<{ id: string; version: number }>;
  artifactId: string;
  summaryId: string;
  revision: string;
  window: HealthContextWindow;
  current(): boolean;
}>;

export type OverviewSummaryReceipt = MountedOverviewSummary &
  Readonly<{ confirmProtected(): Promise<boolean> }>;

const mounted = new WeakMap<object, MountedOverviewSummary>();

/** Only the mounted, settled card supplies an exact owner. Never store its body. */
export function attachOverviewSummary(
  owner: object,
  target: MountedOverviewSummary,
) {
  mounted.set(owner, target);
  return () => {
    if (mounted.get(owner) === target) mounted.delete(owner);
  };
}

export function captureOverviewSummary(owner: object, mountedSession: number) {
  const target = mounted.get(owner);
  if (target?.mountedSession !== mountedSession || !target.current()) return;
  let retired = false;
  return {
    ...target,
    current: () => {
      retired ||= mounted.get(owner) !== target || !target.current();
      return !retired;
    },
  } satisfies MountedOverviewSummary;
}
