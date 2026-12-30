import { bindPastHistoryActionCandidateProof } from './pastHistoryActionCandidates';
import { carryOutApprovedSave } from '../../ragConversation/carryOutApprovedSave';
import { templateOwnerSaveHooks } from '../../ragConversation/conversationApprovedSaveLease';
import { isUsersOwnRequest } from '../../conversationTools/conversationToolContext';
import { statementSaveDeclaration } from '../../conversationTools/statementSaveDeclarations';
import { conversationIntentRequests } from './conversationIntent';
import { fingerprint, stableJson } from './evidenceUtils';
import type { EvidenceBatch, LocalActionTool } from '@orot/agent-runtime';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { RagConversationObserver } from '../../ragConversation/service';
import {
  hasConversationMemoryCommand,
  isEligibleConversationMemorySource,
} from '../../manualHistory/conversationHistoryIntent';
import { buildManualHistoryEvidence } from './manualHistoryEvidence';
import { conversationHistoryAvailable } from './conversationSaveAvailability';
const declared = statementSaveDeclaration('save-past-health-history')!;
/** Select whole user-authored messages, preserving qualifiers and negation; the host owns consent. */
export function conversationHistoryAction(input: {
  data: AiFeatureLocalData;
  registry: LocalEvidenceReferenceRegistry;
  observer?: RagConversationObserver;
  question: string;
  admittedQuestions: readonly string[];
  currentAdmittedQuestions?: () => readonly string[];
  onCommitted?: () => void;
}): LocalActionTool[] {
  const { data, registry, observer, question } = input;
  const session = observer?.retentionSession;
  const requestId = observer?.retentionRequestId;
  if (
    !conversationHistoryAvailable(data, observer) ||
    !observer ||
    !session ||
    !requestId ||
    !data.saveConversationHistory
  )
    return [];
  const candidates = () => [
    ...(observer.inputOrigin === 'shortcut' && !isUsersOwnRequest(observer)
      ? []
      : [{ id: requestId, question }]),
    ...(observer.retainedHistory ?? []).filter(turn =>
      (input.currentAdmittedQuestions?.() ?? input.admittedQuestions).includes(
        turn.question,
      ),
    ),
  ];
  let approvedSignal: AbortSignal | undefined;
  let approved: { requestId: string; text: string } | undefined;
  const selection = (value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    const obj = value as Record<string, unknown>;
    if (Object.keys(obj).length !== 1 || typeof obj.userMessage !== 'string')
      return undefined;
    const matches = candidates().filter(c => c.question === obj.userMessage);
    const selected =
      matches.find(c => c.id === requestId) ??
      (matches.length === 1 ? matches[0] : undefined);
    if (
      !selected ||
      Object.values(conversationIntentRequests).includes(selected.question) ||
      selected.question === '오늘의 보고서' ||
      hasConversationMemoryCommand(selected.question) ||
      !isEligibleConversationMemorySource(selected.question)
    )
      return undefined;
    return { requestId: selected.id, text: selected.question };
  };
  const resultEvidence = async (
    id: string,
    signal: AbortSignal,
    expected?: import('@orot/domain').ManualHistoryEvidence,
  ): Promise<EvidenceBatch> => {
    if (signal.aborted) throw new Error('History save cancelled.');
    const evidence = await data.manualHistory.getEvidence(id);
    if (
      signal.aborted ||
      !evidence ||
      evidence.sourceEntryId !== id ||
      (expected !== undefined && stableJson(evidence) !== stableJson(expected))
    )
      throw new Error('Saved history is no longer the approved result.');
    const { items } = buildManualHistoryEvidence({
      candidates: [evidence],
      repository: data.manualHistory,
      registry,
    });
    const coverage = {
      sourceKind: 'personal_record' as const,
      searchedSourceIds: items.map(item => item.sourceId),
      gaps: [] as string[],
      truncated: false,
      resultLimit: 1,
      returnedCount: items.length,
    };
    return { items, coverage: [coverage], conflicts: [] };
  };
  const saveRequest = (
    selected: { requestId: string; text: string },
    operation: { operationRunId: string; operationKey: string },
  ) => ({
    requestId,
    sessionId: session.id,
    sessionVersion: session.version,
    question,
    approvedSource: selected,
    operation,
  });
  const matchedApproval = (value: unknown, signal: AbortSignal) => {
    const selected = selection(value);
    return approved &&
      approvedSignal === signal &&
      selected &&
      !signal.aborted &&
      approved.requestId === selected.requestId &&
      approved.text === selected.text
      ? selected
      : undefined;
  };
  const actions: LocalActionTool[] = [
    {
      id: declared.name,
      version: '2',
      description: declared.description,
      inputSchema: declared.inputSchema,
      parseInput(value) {
        return selection(value)
          ? { userMessage: (value as { userMessage: string }).userMessage }
          : undefined;
      },
      async authorize(value, signal) {
        approved = undefined;
        const selected = selection(value);
        if (!selected || signal.aborted) return false;
        if (!(await observer.confirmHistorySave?.(selected.text, signal)))
          return false;
        if (signal.aborted) return false;
        approved = selected;
        approvedSignal = signal;
        return true;
      },
      async recover({
        input: value,
        signal,
        operationRunId,
        operationKey,
        evidenceReferences,
      }) {
        const selected = matchedApproval(value, signal);
        if (!selected) return undefined;
        approved = undefined;
        const id = await data.recoverConversationHistory?.(
          saveRequest(selected, { operationRunId, operationKey }),
          signal,
        );
        if (!id || signal.aborted) return undefined;
        const evidence = await data.manualHistory.getEvidence(id);
        if (
          evidence?.sourceEntryId !== id ||
          signal.aborted ||
          evidenceReferences.length !== 1
        )
          return undefined;
        const original = registry.resolve(evidenceReferences[0]);
        const revision = fingerprint(evidence);
        return original?.sourceId === id &&
          original.evidenceId === id &&
          original.sourceRevision === revision &&
          original.evidenceRevision === revision
          ? evidenceReferences
          : undefined;
      },
      async recoverResult({
        input: value,
        signal,
        operationRunId,
        operationKey,
      }) {
        const selected = matchedApproval(value, signal);
        if (!selected) return undefined;
        approved = undefined;
        const saved = await data.recoverConversationHistoryResult?.(
          saveRequest(selected, { operationRunId, operationKey }),
          signal,
        );
        if (!saved || signal.aborted) return undefined;
        const batch = await resultEvidence(saved.id, signal, saved.evidence);
        return signal.aborted ? undefined : batch;
      },
      async execute({ input: value, signal, operationRunId, operationKey }) {
        const selected = matchedApproval(value, signal);
        if (!selected) throw new Error('A fresh user decision is required.');
        approved = undefined;
        const owner = observer.templateProposalOwner;
        const baseInput = saveRequest(selected, {
          operationRunId,
          operationKey,
        });
        let savedId: string | undefined;
        const outcome = await carryOutApprovedSave<EvidenceBatch>({
          ...templateOwnerSaveHooks(owner),
          lease: observer.onApprovedSave?.(),
          signal,
          sameOwner: () =>
            (owner?.ownerOnly?.() ??
              owner?.sameOwner?.() ??
              owner?.current() ??
              true) &&
            observer.expectedConversationModel?.isCurrent?.() !== false,
          write: async (fence, writeSignal) => {
            savedId = await data.saveConversationHistory!(
              { ...baseInput, current: fence },
              writeSignal,
            );
            return savedId
              ? { items: [], coverage: [], conflicts: [] }
              : undefined;
          },
          readback: async (fence, confirmSignal) => {
            const recovered = await data.recoverConversationHistoryResult?.(
              baseInput,
              confirmSignal,
              true,
            );
            const id = recovered?.id ?? savedId;
            if (!id || !fence()) return undefined;
            const batch = await resultEvidence(
              id,
              confirmSignal,
              recovered?.evidence,
            );
            return fence() ? batch : undefined;
          },
        });
        if (outcome.status !== 'committed')
          throw new Error('The approved health history could not be saved.');
        input.onCommitted?.();
        return outcome.value;
      },
    },
  ];
  return bindPastHistoryActionCandidateProof(actions, () =>
    candidates().some(
      ({ question: userMessage }) => !!selection({ userMessage }),
    ),
  );
}
