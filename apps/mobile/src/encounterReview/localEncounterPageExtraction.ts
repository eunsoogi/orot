import type { ExecutionConsentPort } from '@orot/agent-runtime';
import type { SelectedAiResolution } from '../aiFeatures/integration/provider';
import { encounterPageModel } from './encounterPageModel';
import { createEncounterStartAdmission } from './startAdmission';
import { extractLocalTranscriptPages } from './extractLocalTranscriptPages';
import type { openLocalTranscriptPages } from './localTranscriptPages';
import type { openAppleTranscriptRevisionLease } from './appleTranscriptRevisionLease';
import { isOnDeviceAppDataProvider } from '../agent/execution/appDataModelAllowlist';
import { localEncounterPageHandoff } from '../providers/encounterPages/encounterPageRoutes';

type LocalPages = Awaited<ReturnType<typeof openLocalTranscriptPages>>;
type ApplePage = Awaited<ReturnType<LocalPages['next']>>;
type AppleRevisionLease = NonNullable<
  Awaited<ReturnType<typeof openAppleTranscriptRevisionLease<ApplePage>>>
>;

/** The explicit local route prepares generation only. No graph checkpoint can
 * persist an in-progress page or resume generation from this function. */
export async function prepareLocalEncounterExtraction(input: {
  readonly read: Pick<
    Parameters<typeof openLocalTranscriptPages>[0],
    'sourceId' | 'signal' | 'ownerCurrent'
  >;
  readonly selected: Extract<SelectedAiResolution, { status: 'ready' }>;
  readonly consent: ExecutionConsentPort;
  readonly executionId: string;
  /** The Apple operation retains this lease until presentation or retirement. */
  readonly revisionLease: AppleRevisionLease;
  readonly progress?: (completed: number) => void;
}): ReturnType<typeof extractLocalTranscriptPages> {
  const { read, selected, revisionLease } = input;
  const aborted = () => ({
    status: read.signal.aborted
      ? ('cancelled' as const)
      : ('unavailable' as const),
  });
  const witness = selected.onDeviceSelectionWitness;
  const handoff = localEncounterPageHandoff(selected.provider.id);
  if (
    !witness ||
    selected.remoteProcessing ||
    selected.option.privacyBoundary !== 'on-device' ||
    !isOnDeviceAppDataProvider(selected.provider.id) ||
    selected.selection.providerId !== selected.provider.id ||
    !handoff ||
    selected.selection.modelId !== selected.modelId ||
    !revisionLease.matches(input.executionId, read.sourceId)
  )
    return aborted();

  const admission = createEncounterStartAdmission(
    selected,
    input.consent,
    true,
  );
  const owner = new AbortController();
  const cancel = () => owner.abort();
  const checkSelection = () => {
    if (!admission.selectionCurrent()) cancel();
  };
  const current = () =>
    !read.signal.aborted &&
    !owner.signal.aborted &&
    read.ownerCurrent() &&
    admission.selectionCurrent() &&
    revisionLease.confirm();
  read.signal.addEventListener('abort', cancel, { once: true });
  revisionLease.signal.addEventListener('abort', cancel, { once: true });
  let unsubscribe: (() => void) | undefined;
  try {
    unsubscribe = witness.subscribe(checkSelection);
    if (!current()) return aborted();
    let pageIndex = 0;
    const pages: LocalPages = {
      signal: owner.signal,
      async confirm() {
        return current();
      },
      async next() {
        if (!current()) return null;
        return (await revisionLease.readPage(pageIndex++)) ?? null;
      },
      dispose: cancel,
    };
    return await extractLocalTranscriptPages({
      sourceId: read.sourceId,
      signal: read.signal,
      selectionCurrent: current,
      reportInvalidCandidates: true,
      pages,
      progress: input.progress,
      extract: encounterPageModel({
        sourceId: read.sourceId,
        executionId: input.executionId,
        selected,
        consent: admission.consent,
        selectionCurrent: current,
        bindPage(request, index) {
          const receipt = revisionLease.receiptForModel();
          if (!receipt) return false;
          handoff(request, receipt, index);
          return true;
        },
      }),
    });
  } catch {
    return aborted();
  } finally {
    unsubscribe?.();
    revisionLease.signal.removeEventListener('abort', cancel);
    read.signal.removeEventListener('abort', cancel);
  }
}
