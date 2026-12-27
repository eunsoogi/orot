import { nativeToolParameterSchema } from '@orot/agent-runtime';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { conversationAnswerMemoryAction } from '../../aiFeatures/integration/conversationAnswerMemoryAction';
import { conversationAuthoredMemoryAction } from '../../aiFeatures/integration/conversationAuthoredMemoryAction';
import { conversationHealthSummaryBookmarkAction } from '../../aiFeatures/integration/conversationHealthSummaryBookmarkAction';
import { conversationHistoryAction } from '../../aiFeatures/integration/conversationHistoryAction';
import { conversationPriorAuthoredMemoryAction } from '../../aiFeatures/integration/conversationPriorAuthoredMemoryAction';
import { conversationVisitQuestionsBookmarkAction } from '../../aiFeatures/integration/conversationVisitQuestionsBookmarkAction';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createOrdinaryMemorySidecar } from '../../ragConversation/ordinaryMemorySidecar';
import type { RagConversationObserver } from '../../ragConversation/service';

/** Every action the text Conversation builders can offer. Synthetic owners
 * only open each builder's gate; no action is authorized or run. */
export const conversationActionCatalog = (): string[] =>
  conversationActions().map(action => action.id);

/** The same actions in the declaration form a call registers. */
export const conversationActionDefinitions = () =>
  conversationActions().map(({ id, description, inputSchema }) => ({
    name: id,
    description,
    inputSchema: nativeToolParameterSchema(inputSchema),
  }));

function conversationActions() {
  const yes = () => true;
  const noIO = jest.fn();
  const session = { id: 'session', version: 0 };
  const model = { providerId: APPLE_PROVIDER_ID, modelId: 'local' };
  const prior = '저는 매일 아침에 삼십 분씩 걸어요.';
  const observer = {
    inputOrigin: 'composer',
    retentionSession: session,
    retentionRequestId: 'request',
    confirmHistorySave: noIO,
    expectedConversationModel: { ...model, isCurrent: yes },
    templateProposalOwner: { ...model, current: yes },
    retainedHistory: [{ id: 'answer', question: prior, answer: 'synthetic' }],
  } as unknown as RagConversationObserver;
  const data = {
    saveConversationHistory: noIO,
    recoverConversationHistoryResult: noIO,
    openConversationArtifactStorage: noIO,
    confirmAuthoredMemoryTerminal: noIO,
  } as never;
  const bookmark = (extra: Partial<RagConversationObserver>) =>
    conversationHealthSummaryBookmarkAction({ ...observer, ...extra }, 'run')
      .actions;
  const lease = { lease: session, current: yes };
  return [
    createOrdinaryMemorySidecar({
      question: prior,
      runId: 'run',
      stage: noIO,
    }),
    ...conversationHistoryAction({
      data,
      registry: new LocalEvidenceReferenceRegistry(),
      observer,
      question: prior,
      admittedQuestions: [],
    }),
    conversationPriorAuthoredMemoryAction({
      data,
      observer,
      question: '오늘 기분은 어때요?',
      history: {
        priorTurns: [],
        references: [],
        protectedAuthoredSources: [
          { id: 'prior', createdAt: '2026-01-01T00:00:00Z', question: prior },
        ],
      } as never,
      runId: 'run',
    })?.action,
    ...conversationAuthoredMemoryAction({
      data,
      observer,
      question: prior,
      terminal: { owner: observer.templateProposalOwner!, runId: 'run' },
    }).actions,
    ...conversationAnswerMemoryAction({
      data,
      observer,
      admittedAnswerIds: new Set(['answer']),
    }).actions,
    ...bookmark({
      reportBookmark: { ...lease, kind: 'daily-report' } as never,
    }),
    ...bookmark({ reportBookmark: { ...lease, kind: 'summary' } as never }),
    ...bookmark({ possibilityBookmark: lease as never }),
    ...conversationVisitQuestionsBookmarkAction(
      { ...observer, visitQuestionsBookmark: lease as never },
      'run',
      { scope: 'visit-questions-link', isCurrent: yes } as never,
    ).actions,
  ].flatMap(action => (action ? [action] : []));
}
