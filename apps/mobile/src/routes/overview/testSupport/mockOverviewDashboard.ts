import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/focusedNavigator';
import '../../../../test-support/mocks/ownedMemoryDatabase';
jest.mock('../../../ragConversation/conversationDirectPhotoPorts', () => ({
  conversationDirectPhotoPorts: {
    hasPicker: () => false,
    pick: jest.fn(),
    authorization: jest.fn(),
    grant: jest.fn(),
  },
}));
jest.mock('../../../ragConversation/ConversationSessionsContext', () => ({
  ...jest.requireActual('../../../ragConversation/ConversationSessionsContext'),
  useConversationSessions: jest.fn(),
}));
jest.mock('../OverviewMetrics', () => ({ OverviewMetrics: () => null }));
