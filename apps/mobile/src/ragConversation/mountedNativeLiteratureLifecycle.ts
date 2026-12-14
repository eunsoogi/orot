import type { RagConversationOutcome } from './service';
import type { MountedNativeLiteraturePress } from './sceneNativeLiteratureDispatch';

export interface NativeMountedLiteratureLifecycle {
  readonly pressedDraft: string;
  current(): boolean;
  retire(): void;
  begin(callback: (accepted: boolean) => void): boolean;
  runSignedGraph(
    signal: AbortSignal,
  ): Promise<RagConversationOutcome> | undefined;
}

/** This mounted JS object has no worker start, approval, result or replay API. */
export function adaptMountedNativeLiteratureLifecycle(
  native: NativeMountedLiteratureLifecycle,
): MountedNativeLiteraturePress {
  return {
    pressedDraft: native.pressedDraft,
    isCurrent: () => native.current(),
    retire: () => native.retire(),
    beginGraphOwnership: () =>
      new Promise(resolve => {
        if (!native.current() || !native.begin(resolve)) resolve(false);
      }),
    async runSignedGraph(signal) {
      if (!native.current() || signal.aborted)
        return { status: 'failure', kind: 'cancelled' };
      return (
        (await native.runSignedGraph(signal)) ?? {
          status: 'failure',
          kind: 'unavailable',
        }
      );
    },
  };
}
