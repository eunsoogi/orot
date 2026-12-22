import { render, screen } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import { ConversationScreen } from '../../ragConversation/ConversationScreen';
import { ConversationSessionsProvider } from '../../ragConversation/ConversationSessionsContext';

const active = Object.assign(() => true, {
  route: { isCurrent: () => true, subscribe: () => () => {} },
});

/** Open the conversation whose latest card is a saved Health Record Summary. */
export async function mountHealthSummaryConversation(
  options: ComponentProps<typeof ConversationSessionsProvider>['options'],
  onSend: ComponentProps<typeof ConversationScreen>['onSend'],
) {
  const view = await render(
    <ConversationSessionsProvider options={options}>
      <ConversationScreen
        onSend={onSend}
        isEntryCurrent={active}
        onBack={jest.fn()}
        onOpenSource={jest.fn()}
      />
    </ConversationSessionsProvider>,
  );
  await screen.findByTestId('health-summary-card');
  return view;
}
