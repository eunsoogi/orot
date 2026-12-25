import type { ConversationScreenProps } from '../ConversationScreenProps';
import type { requireSelectedAi } from '../../aiFeatures/integration/provider';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { nativeChatGPTSelectionServices } from '../../providers/selection/chatGPTServices';
import { appointment } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createConversationSummaryIntegration } from '../../aiFeatures/integration/conversationSummaryIntegration';
import { createConversationDailyReport } from '../../aiFeatures/integration/conversationDailyReport';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createInlineVisitReview } from '../../nextVisitQuestions/inlineVisitReview';

/** Preserve the caller's real request check in finish while stubbing the
 * three action endpoints. Create fresh approval, account and routing spies per case. */
export function templateDispatchEndpoints(
  selected: ReturnType<typeof requireSelectedAi>,
  answer: string,
  finish: ConversationScreenProps['onSend'],
) {
  const { selection } = selected;
  const visit = jest.fn<
    ReturnType<NonNullable<ConversationScreenProps['prepareVisitQuestions']>>,
    Parameters<NonNullable<ConversationScreenProps['prepareVisitQuestions']>>
  >(async (...args) => ({
    ...(await finish(...args)),
    status: 'answer',
    answer,
    citations: [],
    visitQuestions: {
      appointment,
      review: createInlineVisitReview('synthetic', [], [], []),
      validateSource: async () => true,
    },
  }));
  const rag = jest.fn(finish);
  // Other actions are endpoint spies: this test checks routing, not health analysis.
  const daily = jest.fn<
    ReturnType<ReturnType<typeof createConversationDailyReport>>,
    Parameters<ReturnType<typeof createConversationDailyReport>>
  >((question, _today, signal, observer) =>
    finish(question, [], signal, observer),
  );
  jest.mocked(createConversationDailyReport).mockReturnValue(daily);
  const authorize = jest.fn(async () => 'authorized' as const);
  const integration = createConversationSummaryIntegration({
    dailyReport: {} as never,
    dailyReportSources: {} as never,
    consent: { authorize },
    dependencies: {},
    loadData: async () => {
      throw new Error('Proposal cannot access contextual health data');
    },
    selectedAi: async () => selected,
    registry: new LocalEvidenceReferenceRegistry(),
    sendRagMessage: rag,
    loadSavedVisitQuestions: jest.fn(),
  });
  const loadSelection = jest
    .spyOn(providerSelectionStore, 'load')
    .mockResolvedValue(selection);
  const loadAccount = jest
    .spyOn(nativeChatGPTSelectionServices, 'loadAccountSummary')
    .mockResolvedValue({
      issuedClientID: 'synthetic',
      requiresSignIn: false,
      hasDirectPlanAccess: true,
    });
  return {
    visit,
    rag,
    daily,
    authorize,
    integration,
    loadSelection,
    loadAccount,
  };
}
