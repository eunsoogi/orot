import { nativeToolParameterSchema } from '@orot/agent-runtime';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { conversationAnswerMemoryAction } from '../../aiFeatures/integration/conversationAnswerMemoryAction';
import { conversationHealthSummaryBookmarkAction } from '../../aiFeatures/integration/conversationHealthSummaryBookmarkAction';
import { conversationVisitQuestionsBookmarkAction } from '../../aiFeatures/integration/conversationVisitQuestionsBookmarkAction';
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
    expectedConversationModel: { ...model, isCurrent: yes },
    templateProposalOwner: { ...model, current: yes },
    retainedHistory: [{ id: 'answer', question: prior, answer: 'synthetic' }],
  } as unknown as RagConversationObserver;
  const data = {
    openConversationArtifactStorage: noIO,
  } as never;
  const bookmark = (extra: Partial<RagConversationObserver>) =>
    conversationHealthSummaryBookmarkAction({ ...observer, ...extra }, 'run')
      .actions;
  const lease = { lease: session, current: yes };
  return [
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
