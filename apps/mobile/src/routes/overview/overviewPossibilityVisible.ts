import type { Display } from './useOverviewPossibilityArtifact';

/** Allow an already-admitted original to park inside its native protection surface. */
export function overviewPossibilityVisible({
  admitted,
  retained,
  display,
  active,
  session,
  phase,
  lease,
  sameKey,
}: {
  admitted: boolean;
  retained: boolean;
  display: Display;
  active: boolean;
  session: { restoring?: boolean; modelSelectionPending?: boolean } | undefined;
  phase: string | null | undefined;
  lease: unknown;
  sameKey: boolean;
}): Display {
  if (!admitted && !retained)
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
    !retained &&
    display.detail.possibilityOriginalCurrent?.() !== true
    ? { state: 'error' }
    : display;
}
