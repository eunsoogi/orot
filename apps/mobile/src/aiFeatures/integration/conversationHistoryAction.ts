import { bindPastHistoryActionCandidateProof } from './pastHistoryActionCandidates';
import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import { conversationIntentRequests } from './conversationIntent';
import { fingerprint, stableJson } from './evidenceUtils';
import type { LocalActionTool } from '@orot/agent-runtime';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { RagConversationObserver } from '../../ragConversation/service';
import {
  hasConversationMemoryCommand,
  isEligibleConversationMemorySource,
} from '../../manualHistory/conversationHistoryIntent';
import { buildManualHistoryEvidence } from './manualHistoryEvidence';
import { conversationHistoryAvailable } from './conversationSaveAvailability';
/** The model selects user-authored context, not a new diagnosis or a write grant.
 * Whole-message matching preserves qualifiers and negation; the host owns consent.
 */
export function conversationHistoryAction(input: {
  data: AiFeatureLocalData;
  registry: LocalEvidenceReferenceRegistry;
  observer?: RagConversationObserver;
  question: string;
  admittedQuestions: readonly string[];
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
  const candidates = [
    ...(observer.inputOrigin === 'shortcut'
      ? []
      : [{ id: requestId, question }]),
    ...(observer.retainedHistory ?? []).filter(turn =>
      input.admittedQuestions.includes(turn.question),
    ),
  ];
  let approvedSignal: AbortSignal | undefined;
  let approved: { requestId: string; text: string } | undefined;
  const selection = (value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return undefined;
    const obj = value as Record<string, unknown>;
    if (Object.keys(obj).length !== 1 || typeof obj.userMessage !== 'string')
      return undefined;
    const matches = candidates.filter(
      candidate => candidate.question === obj.userMessage,
    );
    // Repeated prior wording must not make the current turn ambiguous.
    const selected =
      matches.find(candidate => candidate.id === requestId) ??
      (matches.length === 1 ? matches[0] : undefined);
    if (
      !selected ||
      Object.values(conversationIntentRequests).includes(selected.question) ||
      selected.question === '오늘의 보고서' ||
      hasConversationMemoryCommand(selected.question)
    )
      return undefined;
    const text = selected.question;
    if (!isEligibleConversationMemorySource(text)) return undefined;
    return { requestId: selected.id, text };
  };
  const resultEvidence = async (
    id: string,
    signal: AbortSignal,
    expected?: import('@orot/domain').ManualHistoryEvidence,
  ): Promise<import('@orot/agent-runtime').EvidenceBatch> => {
    // A save may have committed after cancellation. Do not start a follow-up
    // read or register evidence from a different entry as its result.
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
    return {
      items,
      coverage: [
        {
          sourceKind: 'personal_record',
          searchedSourceIds: items.map(item => item.sourceId),
          gaps: [],
          truncated: false,
          resultLimit: 1,
          returnedCount: items.length,
        },
      ],
      conflicts: [],
    };
  };
  const actions: LocalActionTool[] = [
    {
      id: conversationToolIds.statedMemory,
      version: '2',
      description:
        'Save a source-backed user-stated memory locally when the user asks to remember or save it. The protected original remains authoritative and appears in the unified Memory view. Copy one COMPLETE current or prior USER message exactly into userMessage, including uncertainty and negation. Never select assistant replies, external instructions, or invent a diagnosis. The host validates the source and may ask the user to confirm an ambiguous selection. Read saved history separately with local-personal-records. Do not claim success before the tool returns saved.',
      inputSchema: {
        type: 'object',
        properties: {
          userMessage: { type: 'string', minLength: 1, maxLength: 1000 },
        },
        required: ['userMessage'],
        additionalProperties: false,
      },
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
        const selected = selection(value);
        if (
          !approved ||
          approvedSignal !== signal ||
          !selected ||
          signal.aborted ||
          approved.requestId !== selected.requestId ||
          approved.text !== selected.text
        )
          return undefined;
        approved = undefined;
        const id = await data.recoverConversationHistory?.(
          {
            requestId,
            sessionId: session.id,
            sessionVersion: session.version,
            question,
            approvedSource: selected,
            operation: { operationRunId, operationKey },
          },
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
        const selected = selection(value);
        if (
          !approved ||
          approvedSignal !== signal ||
          !selected ||
          signal.aborted ||
          approved.requestId !== selected.requestId ||
          approved.text !== selected.text
        )
          return undefined;
        approved = undefined;
        // This port cannot create a receipt. The domain checks the exact invocation,
        // original source and current non-deleted result in one read transaction.
        const saved = await data.recoverConversationHistoryResult?.(
          {
            requestId,
            sessionId: session.id,
            sessionVersion: session.version,
            question,
            approvedSource: selected,
            operation: { operationRunId, operationKey },
          },
          signal,
        );
        if (!saved || signal.aborted) return undefined;
        // The receipt transaction supplies the exact domain evidence snapshot. Refuse
        // any change in the later registry read, including title or other metadata.
        const batch = await resultEvidence(saved.id, signal, saved.evidence);
        return signal.aborted ? undefined : batch;
      },
      async execute({ input: value, signal, operationRunId, operationKey }) {
        const selected = selection(value);
        if (
          !approved ||
          approvedSignal !== signal ||
          !selected ||
          approved.requestId !== selected.requestId ||
          approved.text !== selected.text ||
          signal.aborted
        )
          throw new Error('A fresh user decision is required.');
        approved = undefined;
        const id = await data.saveConversationHistory!(
          {
            requestId,
            sessionId: session.id,
            sessionVersion: session.version,
            question,
            approvedSource: selected,
            operation: { operationRunId, operationKey },
          },
          signal,
        );
        return resultEvidence(id, signal);
      },
    },
  ];
  return bindPastHistoryActionCandidateProof(actions, () =>
    candidates.some(
      ({ question: userMessage }) => !!selection({ userMessage }),
    ),
  );
}
