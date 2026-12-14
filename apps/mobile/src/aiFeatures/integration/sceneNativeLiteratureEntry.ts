import { readMedGemmaMedicalSearchProvider } from '../../agent/execution/ownedMedGemmaMedicalConsent';
import { publicMedicalQueryConsent } from '../../agent/execution/publicMedicalQueryConsent';
import type { LocalMedGemmaPublicLiteraturePort } from '../../providers/medgemma/selectedLocalMedGemmaPublicLiterature';
import type { ProviderSelection } from '../../providers/selection/types';
import type { RagConversationOutcome } from '../../ragConversation/service';
import { emptyConversationSnapshot } from './conversationEntryTargets';
import { explicitConversationLiteratureRoute } from './explicitConversationLiteratureRoute';
import { createExternalConversationEvidence } from './externalConversationEvidence';
import { executionOptions } from './featureServiceExecution';
import { operationRunId } from './featureRunIdentity';
import type { RagConversationServiceDependencies } from './ragConversationServiceDependencies';
import { resolveMedGemmaConversation } from './selectedAiProviderResolution';

/** One exact press transferred by the private native receiver. This does not
 * come from a JS model ID, restored conversation or ordinary composer event. */
export interface SelectedNativeLiteraturePress {
  readonly pressedDraft: string;
  readonly selection: ProviderSelection;
  readonly selectedRuntime: LocalMedGemmaPublicLiteraturePort;
  /** Presentation lease remains current after the worker drains/releases its receiver,
   * until this caller settles the existing Conversation graph. */
  isCurrent(): boolean;
  subscribeInvalidation(listener: () => void): () => void;
  retire(): void;
}

/** Uses the same Conversation runner and public adapter, without opening
 * personal records/history, substituting providers, or starting another search. */
export type SceneNativeLiteratureDependencies = Pick<
  RagConversationServiceDependencies,
  | 'consent'
  | 'externalEvidence'
  | 'registry'
  | 'ragRunner'
  | 'createOperationRunId'
>;

export function createSceneNativeLiteratureEntry(
  deps: SceneNativeLiteratureDependencies,
) {
  const used = new WeakSet<SelectedNativeLiteraturePress>();
  return async function sendSelectedNativePublicLiterature(
    press: SelectedNativeLiteraturePress,
    signal: AbortSignal,
  ): Promise<RagConversationOutcome> {
    if (used.has(press)) return { status: 'failure', kind: 'unavailable' };
    used.add(press);
    const controller = new AbortController();
    const abort = () => controller.abort();
    const current = () =>
      !signal.aborted && !controller.signal.aborted && press.isCurrent();
    let detach: (() => void) | undefined;
    signal.addEventListener('abort', abort, { once: true });
    try {
      if (!current()) return { status: 'failure', kind: 'cancelled' };
      detach = press.subscribeInvalidation(abort);
      const question = press.pressedDraft.trim();
      if (
        question.length > 1000 ||
        !explicitConversationLiteratureRoute(question)
      )
        return { status: 'failure', kind: 'validation_failed' };
      if (!current()) return { status: 'failure', kind: 'cancelled' };
      const selected = await resolveMedGemmaConversation(
        press.selection,
        press.selectedRuntime,
        current,
      );
      if (!current()) return { status: 'failure', kind: 'cancelled' };
      if (selected.status !== 'ready' || selected.remoteProcessing)
        return { status: 'failure', kind: 'unavailable' };
      const owner = readMedGemmaMedicalSearchProvider(selected.provider);
      if (!owner?.publishNativePublicResult)
        return { status: 'failure', kind: 'unavailable' };
      const external = createExternalConversationEvidence(
        deps.externalEvidence,
        publicMedicalQueryConsent(deps.consent, owner),
      );
      const defaults = executionOptions({
        selected,
        operationRunId: deps.createOperationRunId?.() ?? operationRunId(),
        consent: deps.consent,
        registry: deps.registry,
        tools: [external.tool],
        external,
        consentPurpose: 'record_conversation',
      });
      const result = await deps.ragRunner(
        {
          question,
          entryIntent: 'medical-literature',
          suppressA2UIPresentation: true,
          previousMessages: [],
          loadCurrentEvidence: emptyConversationSnapshot,
          rag: { search: async () => [] },
          workflow: {
            ...defaults,
            execution: {
              ...defaults.execution,
              allowedScope: {
                sourceKinds: ['external_medical'],
                sourceIds: ['europe-pmc'],
              },
              budget: {
                ...defaults.execution.budget,
                maxToolCalls: 1,
                maxResearchCycles: 1,
              },
            },
            revalidateEvidence: async (refs, revalidationSignal) =>
              current() &&
              !revalidationSignal.aborted &&
              refs.every(ref => external.validates(ref)),
          },
        },
        { signal: controller.signal },
      );
      return current() ? result : { status: 'failure', kind: 'cancelled' };
    } catch {
      return {
        status: 'failure',
        kind:
          signal.aborted || controller.signal.aborted
            ? 'cancelled'
            : 'unavailable',
      };
    } finally {
      signal.removeEventListener('abort', abort);
      abort();
      try {
        detach?.();
      } finally {
        press.retire();
      }
    }
  };
}
