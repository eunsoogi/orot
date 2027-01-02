import { render, screen } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { ConversationScreen } from '../../ragConversation/ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../../ragConversation/ConversationSessionsContext';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';

const active = Object.assign(() => true, {
  route: { isCurrent: () => true, subscribe: () => () => {} },
});

/** Open the conversation whose latest card is a saved Health Record Summary. */
export async function mountHealthSummaryConversation(
  options: ComponentProps<typeof ConversationSessionsProvider>['options'],
  onSend: ComponentProps<typeof ConversationScreen>['onSend'],
) {
  let store!: ConversationSessions;
  function OwnStore() {
    store = useConversationSessions();
    return null;
  }
  const view = await render(
    // Reduce Motion settles AiResponseText's decorative fade-in immediately in host tests.
    <NavigationMotionContext.Provider value>
      <ConversationSessionsProvider options={options}>
        <OwnStore />
        <ConversationScreen
          onSend={onSend}
          isEntryCurrent={active}
          onBack={jest.fn()}
          onOpenSource={jest.fn()}
        />
      </ConversationSessionsProvider>
    </NavigationMotionContext.Provider>,
  );
  await screen.findByTestId('health-summary-card');
  return Object.assign(view, { store });
}
