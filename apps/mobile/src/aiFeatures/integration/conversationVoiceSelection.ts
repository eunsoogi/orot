import { conversationReceiptSelection } from './conversationReceiptSelection';
import { ownsOverviewPossibilityPreflight } from './overviewConsultedPossibilityOwner';
import { refreshOwnedOverviewNativeContext } from './overviewPossibilityNativeContext';
import { isOnDeviceAppDataSelection } from '../../agent/execution/appDataModelAllowlist';
import type { RagConversationObserver } from '../../ragConversation/service';
import { AiProviderSelectionError, type requireSelectedAi } from './provider';
import { withProviderStage } from '../../providers/diagnostics';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';

/** Fence the actual model selected by the sender against pre-capture consent. */
export function voiceSelectionMatches(
  observer: RagConversationObserver | undefined,
  selected: ReturnType<typeof requireSelectedAi>,
): boolean {
  const expected = observer?.expectedVoiceSelection;
  return (
    !expected ||
    (selected.provider.id === expected.providerId &&
      selected.modelId === expected.modelId)
  );
}

/** Resolve the live selection and reject a changed voice consent binding. */
export async function resolveConversationSelection(
  observer: RagConversationObserver | undefined,
  resolve: () => Promise<ReturnType<typeof requireSelectedAi>>,
  overview?: Parameters<typeof refreshOwnedOverviewNativeContext>[1],
) {
  const ready = await withProviderStage('rag', 'selection', async () =>
    refreshOwnedOverviewNativeContext(
      await resolve(),
      overview,
      observer,
      resolve,
    ),
  );
  const owner = observer?.expectedConversationModel?.isDurablyCurrent;
  if (owner && !(await owner()))
    throw new AiProviderSelectionError('selection-required');
  const selected = conversationReceiptSelection(ready, observer);
  if (observer?.protectedLocalInput && !isOnDeviceAppDataSelection(selected))
    return null;
  return voiceSelectionMatches(observer, selected) ? selected : null;
}

/** The existing text and photo limits apply equally to spoken transcripts. */
export function validConversationInput(
  question: string,
  photo: RagConversationObserver['photoInput'],
): boolean {
  return Boolean(
    (question ||
      photo?.submitted.ocr?.sections.some(section => section.text.trim())) &&
    question.length <= 1000,
  );
}

/** Cancellation wins when a target lookup reports a failure after its signal aborts. */
export function conversationTargetFailure(
  signal: AbortSignal,
  failure: NonNullable<
    Awaited<
      ReturnType<
        typeof import('./conversationEntryTargets').resolveConversationTargets
      >
    >['failure']
  >,
) {
  return {
    status: 'failure' as const,
    kind: signal.aborted ? ('cancelled' as const) : failure,
  };
}

/** Recover metadata only for an app-owned report request, not ordinary follow-up
 * dialogue in a report conversation and never an attachment-driven path. */
function selectForConversationReport(
  deps: RagConversationServiceDependencies,
  entry: import('./conversationIntent').ConversationEntryContext | undefined,
  observer: RagConversationObserver | undefined,
  signal: AbortSignal,
  hasPhoto: boolean,
  parentSignal: AbortSignal | undefined,
) {
  const report = deps.selectedAiForReport;
  return report &&
    !hasPhoto &&
    entry?.intent === 'possibilities' &&
    ((observer?.inputOrigin === 'shortcut' && entry.entryKey !== 'restored') ||
      (observer?.inputOrigin === 'composer' &&
        entry.typedPossibilityReport === true))
    ? () =>
        // Only the owned Overview request waits for the window size itself.
        report(
          signal,
          ownsOverviewPossibilityPreflight(entry, parentSignal, observer),
        )
    : deps.selectedAi;
}

export async function resolveRagModel(
  deps: RagConversationServiceDependencies,
  signal: AbortSignal,
  input: {
    readonly entry?: import('./conversationIntent').ConversationEntryContext;
    readonly observer?: RagConversationObserver;
    /** Actual Overview button signal; a linked execution signal is not its receipt. */
    readonly parentSignal?: AbortSignal;
    readonly hasPhoto: boolean;
  },
) {
  const selectedAi = selectForConversationReport(
    deps,
    input.entry,
    input.observer,
    signal,
    input.hasPhoto,
    input.parentSignal,
  );
  return {
    selectedAi,
    selected: await resolveConversationSelection(input.observer, selectedAi, {
      entry: input.entry,
      signal: input.parentSignal,
    }),
  };
}
