import { subscribeToAppStateChanges } from '../../appEntry/appForeground';
import type { EvidenceReference } from '@orot/agent-runtime';
import { useEffect, useRef, useState } from 'react';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
import { pendingPresentationRead } from '../../storage/pendingPresentationRead';
import {
  beginSourceOpenTiming,
  forwardSourceOpenTiming,
} from '../../providers/sourceOpenDiagnostic';
import { waitForSourcePresentation } from '../../ragConversation/publicSourcePresentation';
import type { ColdConversationSourceOwner } from './coldConversationSourceResolvers';
import type { EvidenceSourceReadResult } from './evidenceRegistry';

export type ScreenState =
  { readonly status: 'loading' } | EvidenceSourceReadResult;

type Request = {
  readonly reference: EvidenceReference;
  readonly sourceOwner?: ColdConversationSourceOwner;
  readonly readSource: (
    reference: EvidenceReference,
    signal: AbortSignal,
  ) => Promise<EvidenceSourceReadResult>;
  readonly readColdSource?: (
    owner: ColdConversationSourceOwner,
    reference: EvidenceReference,
    signal: AbortSignal,
  ) => Promise<EvidenceSourceReadResult>;
  readonly attempt: number;
};

const localHeaderFallbackMs = 160;
const pending: ScreenState = { status: 'loading' };

export function useEvidenceSourceDetailRead({
  reference,
  sourceOwner,
  readSource,
  readColdSource,
  attempt,
}: Request) {
  const timing = useRef<ReturnType<typeof beginSourceOpenTiming>>(undefined);
  const firstPresentationAdmitted = useRef(false);
  const reveal = useRef<() => void>(() => {});
  const reader = sourceOwner ? readColdSource : readSource;
  const [result, setResult] = useState<{
    reference: EvidenceReference;
    sourceOwner?: ColdConversationSourceOwner;
    attempt: number;
    reader: typeof reader;
    state: EvidenceSourceReadResult;
  }>();

  useEffect(() => {
    const controller = new AbortController();
    const active = () => !controller.signal.aborted;
    const observation = beginSourceOpenTiming(
      controller.signal,
      'source_open_detail_start',
    );
    timing.current = observation;
    setResult(undefined);
    // A Conversation citation owns a separate screen. Drop an admitted
    // document on revocation even after the source query has settled.
    const lost = () => {
      if (!active()) return;
      controller.abort();
      setResult({
        reference,
        sourceOwner,
        attempt,
        reader,
        state: { status: 'unavailable' },
      });
    };
    const archived = Boolean(sourceOwner?.archiveCitation);
    const clear = subscribeLocalDataClear(lost);
    const remove = subscribeLocalSourceDeletion((_, ids) => {
      if (archived || !ids || ids.has(reference.sourceId)) lost();
    });
    // A replaced database owner is a real owner change even when no clear or
    // deletion was announced. Compare the settled source's owner identity
    // synchronously on return; this neither re-reads nor shows loading.
    let settled: EvidenceSourceReadResult | undefined;
    const owner = archived
      ? subscribeToAppStateChanges(phase => {
          if (
            phase === 'active' &&
            settled?.status === 'available' &&
            settled.retainedSourceCurrent?.() === false
          )
            lost();
        })
      : undefined;
    const readable = firstPresentationAdmitted.current
      ? undefined
      : waitForSourcePresentation(controller.signal, localHeaderFallbackMs);
    if (readable) reveal.current = readable.shown;
    const load = async (signal: AbortSignal) => {
      if ((readable && !(await readable.ready)) || !active() || signal.aborted)
        return;
      forwardSourceOpenTiming(controller.signal, signal);
      // The fallback also admits this mounted scaffold; retries and source
      // switches do not wait for a layout event that may never repeat.
      firstPresentationAdmitted.current = true;
      const state = sourceOwner
        ? await (readColdSource?.(sourceOwner, reference, signal) ??
            Promise.resolve<EvidenceSourceReadResult>({
              status: 'unavailable',
            }))
        : await readSource(reference, signal);
      if (!active() || signal.aborted) return;
      if (state.status === 'available') {
        if (state.retainedSourceCurrent?.() === false) return lost();
        observation?.mark('source_open_detail_proof');
      }
      settled = state;
      setResult({ reference, sourceOwner, attempt, reader, state });
    };
    const stop = pendingPresentationRead(load, () => {
      if (active())
        setResult({
          reference,
          sourceOwner,
          attempt,
          reader,
          state: { status: 'unavailable' },
        });
    });
    controller.signal.addEventListener('abort', stop, { once: true });
    return () => {
      controller.abort();
      clear?.();
      remove?.();
      owner?.remove();
      reveal.current = () => {};
    };
  }, [attempt, readSource, readColdSource, reader, reference, sourceOwner]);

  return {
    state:
      result?.reference === reference &&
      result.sourceOwner === sourceOwner &&
      result.attempt === attempt &&
      result.reader === reader
        ? result.state
        : pending,
    onHeaderLayout() {
      firstPresentationAdmitted.current = true;
      timing.current?.mark('source_open_detail_header');
      reveal.current();
    },
    onContentLayout() {
      timing.current?.mark('source_open_detail_ready');
    },
  };
}
