import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Text } from 'react-native';
import { ConversationOverviewContent } from '../../ragConversation/ConversationOverviewContent';
import { useConversationSessions } from '../../ragConversation/ConversationSessionsContext';
import { AiFeatureSharedNavigationStateProvider } from '../../aiFeatures/integration/AiFeatureSharedNavigationState';
import { AiFeatureFlow } from '../../aiFeatures/integration/AiFeatureFlow';
import { createAiFeatureServices } from '../../aiFeatures/integration/featureServices';
import type { AiFeatureRouteName } from '../../aiFeatures/integration/aiFeatureNavigation';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { appContentLayoutOwner } from '../../navigation/appContentLayoutPolicy';
import { createNavigationController } from '../../navigation/navigationController';
import type { ConversationSessions } from '../../ragConversation/conversationSessionTypes';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../assistantAppearance/AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => ({
    ready: true,
    value: { name: '합성 비서', avatar: 'neutral' },
    edit: jest.fn(),
  }),
}));

test.each([
  ['overview-health-summary', 'health-summary'],
  ['overview-disease-possibilities', 'possibilities'],
] as const)(
  'focuses only the pushed %s chrome for the retained session',
  async (route, kind) => {
    const navigation = createNavigationController<AiFeatureRouteName>('entry');
    const consent = { authorize: jest.fn() };
    let settle!: (value: { status: 'no_evidence' }) => void;
    const send = jest.fn(
      () =>
        new Promise<{ status: 'no_evidence' }>(resolve => {
          settle = resolve;
        }),
    );
    const services = {
      ...createAiFeatureServices(consent),
      sendRagMessage: send,
    };
    let sessionStore!: ConversationSessions;
    function Path() {
      sessionStore = useConversationSessions();
      return (
        <NavigationRouteAdapter
          controller={navigation}
          contentLayoutOwner={appContentLayoutOwner}
        >
          {actions => {
            const canonical = actions.route.name === 'entry';
            return (
              <ConversationOverviewContent.Provider
                value={canonical ? { body: <Text>한눈에 테스트</Text> } : null}
              >
                <AiFeatureFlow
                  consent={consent}
                  navigation={actions}
                  onOpenArticle={jest.fn()}
                  services={services}
                  canonicalConversationRoot={canonical}
                />
              </ConversationOverviewContent.Provider>
            );
          }}
        </NavigationRouteAdapter>
      );
    }
    const ui = await render(
      <AiFeatureSharedNavigationStateProvider>
        <Path />
      </AiFeatureSharedNavigationStateProvider>,
    );
    try {
      const rootInput = screen.getByTestId('rag-conversation-input');
      const rootProfile = screen.getByTestId('assistant-floating-identity');
      const rootId = sessionStore.getSnapshot().activeId;
      await fireEvent.changeText(rootInput, '기존 초안');
      await act(async () => {
        navigation.push(route);
      });
      expect(screen.getByTestId(`overview-analysis-${kind}`)).toBeVisible();
      expect(screen.getAllByTestId('assistant-floating-identity')).toHaveLength(
        1,
      );
      const detailProfile = screen.getByTestId('assistant-floating-identity');
      expect(detailProfile).toBeVisible();
      expect(detailProfile).not.toBe(rootProfile);
      const detailInput = screen.getByTestId('rag-conversation-input');
      expect(detailInput).not.toBe(rootInput);
      expect(detailInput).toHaveDisplayValue('기존 초안');
      expect(sessionStore.getSnapshot().activeId).toBe(rootId);
      expect(send).not.toHaveBeenCalled();
      await fireEvent.changeText(detailInput, '상세 메시지');
      await fireEvent.press(screen.getByTestId('rag-conversation-send'));
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      expect(screen.getAllByTestId('assistant-current-activity')).toHaveLength(
        1,
      );
      expect(screen.getByTestId('assistant-current-activity')).toBeVisible();
      expect(screen.getByTestId(`overview-analysis-${kind}`)).toBeVisible();
      await act(() => settle({ status: 'no_evidence' }));
      await waitFor(() =>
        expect(screen.queryByTestId('assistant-current-activity')).toBeNull(),
      );
      await fireEvent.changeText(detailInput, '돌아갈 초안');
      await act(async () => {
        expect(await navigation.requestBack()).toBe(true);
      });
      expect(screen.queryByTestId(`overview-analysis-${kind}`)).toBeNull();
      expect(screen.getByTestId('rag-conversation-input')).toBe(rootInput);
      expect(screen.getByTestId('assistant-floating-identity')).toBe(
        rootProfile,
      );
      expect(rootInput).toHaveDisplayValue('돌아갈 초안');
      expect(sessionStore.getSnapshot().activeId).toBe(rootId);
    } finally {
      await ui.unmount();
    }
  },
);
