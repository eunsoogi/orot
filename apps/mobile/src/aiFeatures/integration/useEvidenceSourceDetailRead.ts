import { AppState } from 'react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import { useCallback, useEffect, useRef, useState } from 'react';
import { hasAppointmentPreparationSnapshotSurface } from '../../appointmentReminders/AppointmentPreparationSnapshotSurface';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../../storage/localDataClearEvents';
import { beginSourceOpenTiming } from '../../providers/sourceOpenDiagnostic';
import { waitForSourcePresentation } from '../../ragConversation/publicSourcePresentation';
import type { ColdConversationSourceOwner } from './coldConversationSourceResolvers';
import { watchSavedReportNativeProtection } from '../../generatedReports/savedReportNativeProtection';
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
  const retire = useRef<() => void>(() => {});
  const onProtectionLost = useCallback(() => retire.current(), []);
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
    let presentationCurrent: (() => boolean) | undefined;
    let protection: ReturnType<typeof watchSavedReportNativeProtection>;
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
    if (archived) {
      protection = watchSavedReportNativeProtection(
        controller.signal,
        () => {
          if (protection) lost();
        },
        undefined,
        hasAppointmentPreparationSnapshotSurface
          ? () => presentationCurrent?.() === true
          : undefined,
      );
      retire.current = lost;
    }
    const clear = archived ? subscribeLocalDataClear(lost) : undefined;
    const remove = archived ? subscribeLocalSourceDeletion(lost) : undefined;
    const phase = archived
      ? AppState.addEventListener('change', value => {
          if (value === 'active' && presentationCurrent?.() === false) lost();
        })
      : undefined;
    const readable = firstPresentationAdmitted.current
      ? undefined
      : waitForSourcePresentation(controller.signal, localHeaderFallbackMs);
    if (readable) reveal.current = readable.shown;
    const load = async () => {
      try {
        if ((readable && !(await readable.ready)) || !active()) return;
        // The fallback also admits this mounted scaffold; retries and source
        // switches do not wait for a layout event that may never repeat.
        firstPresentationAdmitted.current = true;
        const state = sourceOwner
          ? await (readColdSource?.(
              sourceOwner,
              reference,
              controller.signal,
            ) ??
              Promise.resolve<EvidenceSourceReadResult>({
                status: 'unavailable',
              }))
          : await readSource(reference, controller.signal);
        if (!active()) return;
        if (state.status === 'available') {
          presentationCurrent = state.retainedSourceCurrent;
          if (presentationCurrent?.() === false) return lost();
          observation?.mark('source_open_detail_proof');
        }
        setResult({ reference, sourceOwner, attempt, reader, state });
      } catch {
        if (active())
          setResult({
            reference,
            sourceOwner,
            attempt,
            reader,
            state: { status: 'unavailable' },
          });
      }
    };
    load();
    return () => {
      controller.abort();
      clear?.();
      remove?.();
      phase?.remove();
      retire.current = () => {};
      reveal.current = () => {};
    };
  }, [attempt, readSource, readColdSource, reader, reference, sourceOwner]);

  return {
    onProtectionLost,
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
