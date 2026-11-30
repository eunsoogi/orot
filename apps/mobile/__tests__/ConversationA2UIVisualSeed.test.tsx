import { render, screen } from '@testing-library/react-native';
import { ConversationA2UIVisualSeed } from '../e2e/ConversationA2UIVisualSeed';
import { ConversationSessionsProvider } from '../src/ragConversation/ConversationSessionsContext';
import { ConversationScreen } from '../src/ragConversation/ConversationScreen';

test('the native fixture publishes one completed synthetic reply through the owning session', async () => {
  const onSend = jest.fn();
  const ui = await render(
    <ConversationSessionsProvider>
      <ConversationA2UIVisualSeed />
      <ConversationScreen
        onBack={jest.fn()}
        onOpenSource={jest.fn()}
        onSend={onSend}
      />
    </ConversationSessionsProvider>,
  );
  try {
    expect(await screen.findByText('합성 첫 번째 문장')).toBeTruthy();
    expect(screen.getByText('합성 두 번째 문장')).toBeTruthy();
    expect(screen.getAllByText('a2ui-probe')).toHaveLength(1);
    expect(
      screen.getAllByTestId('conversation-assistant-message'),
    ).toHaveLength(1);
    expect(onSend).not.toHaveBeenCalled();
  } finally {
    await ui.unmount();
  }
});
