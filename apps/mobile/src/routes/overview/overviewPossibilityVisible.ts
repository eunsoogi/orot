import type { Display } from './useOverviewPossibilityArtifact';

/** Render the exact report only after foreground access is confirmed. */
export function overviewPossibilityVisible({
  admitted,
  display,
  active,
  session,
  phase,
  lease,
  sameKey,
}: {
  admitted: boolean;
  display: Display;
  active: boolean;
  session: { restoring?: boolean; modelSelectionPending?: boolean } | undefined;
  phase: string | null | undefined;
  lease: unknown;
  sameKey: boolean;
}): Display {
  if (!admitted)
    return {
      state:
        active &&
        (session?.restoring ||
          session?.modelSelectionPending ||
          (phase !== 'active' && lease))
          ? 'loading'
          : 'empty',
    };
  if (!sameKey) return { state: 'loading' };
  return display.state === 'ready' &&
    display.detail.possibilityOriginalCurrent?.() !== true
    ? { state: 'error' }
    : display;
}
