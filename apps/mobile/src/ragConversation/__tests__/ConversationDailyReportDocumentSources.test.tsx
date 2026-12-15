// In the conversation source sheet, a cited document's long label wraps so its
// exam date and page stay visible. Synthetic data only.
import '../../../test-support/mocks/conversationExecution';
import { AccessibilityInfo, AppState, Platform } from 'react-native';
import { createDailyReportIdentity } from '@orot/domain';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { DailyReportSourceResolverContext } from '../../aiFeatures/integration/DailyReportSourceLinks';
import { DailyReportSourceSheetScopeProvider } from '../../aiFeatures/integration/DailyReportSourceSheetScope';
import { reference } from '../../diseaseHypotheses/testSupport/taskTestSupport';
import { createNavigationController } from '../../navigation/navigationController';
import { ConversationMessage } from '../ConversationMessage';
import { conversationExecutionNative } from '../conversationExecutionNative';

const originalPhase = AppState.currentState;
const originalPlatform = Platform.OS;

beforeEach(() => {
  jest.useFakeTimers();
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(false);
  AppState.currentState = 'active';
  Platform.OS = 'ios';
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    begin: async () => false,
    isActive: async () => false,
    protectedDataAvailable: async () => true,
    end: () => {},
    subscribe: () => () => {},
  });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  AppState.currentState = originalPhase;
  Platform.OS = originalPlatform;
});

test('a long document label wraps in the conversation source sheet while numbered links stay one line', async () => {
  const navigation = createNavigationController('conversation');
  const key = navigation.getSnapshot().currentRoute.key;
  const current = () => navigation.getSnapshot().currentRoute.key === key;
  const owner = Object.assign(current, {
    route: { isCurrent: current, subscribe: navigation.subscribe },
  });
  const sources = [0, 1].map(index => ({
    ...reference,
    evidenceId: `synthetic-${index}`,
  }));
  const title = `${'synthetic-very-long-imported-checkup-document-name-'.repeat(3)}.pdf`;
  const resolve = jest.fn().mockResolvedValue({
    status: 'current',
    sources,
    presentation: {
      statistics: [],
      directSources: [1, 0],
      otherSources: [],
      documentLabels: [[title, '검사일 2035-01-01', '12쪽'], undefined],
    },
  });
  const id = 'rag-conversation-message-3-report';
  await render(
    <DailyReportSourceSheetScopeProvider owner={owner}>
      <DailyReportSourceResolverContext.Provider value={resolve}>
        <ConversationMessage
          message={{
            id: 3,
            role: 'assistant',
            content: '합성 일일 보고서',
            dailyReport: {
              identity: createDailyReportIdentity('2035-01-01', 'UTC'),
              runId: 'synthetic',
              revision: 1,
            },
          }}
          onOpenSource={jest.fn()}
          onLinkError={jest.fn()}
        />
      </DailyReportSourceResolverContext.Provider>
    </DailyReportSourceSheetScopeProvider>,
  );
  await fireEvent.press(screen.getByTestId(`${id}-sources`));
  await fireEvent(screen.getByTestId('ai-feature-source-detail'), 'layout');
  const member = await screen.findByTestId(`${id}-individual-member-1`);
  expect(member.props.accessibilityLabel).toBe(
    `출처 열기, ${title}, 검사일 2035-01-01, 12쪽`,
  );
  const caption = screen.getByText(`${title} 검사일 2035-01-01 12쪽`);
  expect(caption.props.numberOfLines).toBeUndefined();
  expect(screen.getByText('기록 출처 1 열기').props.numberOfLines).toBe(1);
});
