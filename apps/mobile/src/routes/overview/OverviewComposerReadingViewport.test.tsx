import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Dimensions, Text } from 'react-native';
import { ConversationComposer } from '../../ragConversation/ConversationComposer';
import { getRagConversationCopy } from '../../ragConversation/copy';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { OverviewConversationSurface } from './OverviewConversationSurface';

const session: ConversationSession = {
  id: 1,
  title: 'Overview',
  createdAt: '2026-01-01T00:00:00Z',
  draft: '',
  pendingMessage: null,
  busy: false,
  error: '',
  messages: [],
};

test('large Dynamic Type separates the reading viewport from the same live dock', async () => {
  const original = Dimensions.get('window');
  Dimensions.set({ window: { ...original, fontScale: 1 } });
  const edit = jest.fn();
  const app = await render(
    <OverviewConversationSurface
      session={session}
      composer={
        <ConversationComposer
          value="Retained draft"
          busy={false}
          onChangeText={edit}
          onSend={jest.fn()}
          onCancel={jest.fn()}
        />
      }
    >
      <Text testID="readable-overview-card">Synthetic next visit</Text>
    </OverviewConversationSurface>,
  );
  const disclaimer = getRagConversationCopy().disclaimer;
  const scroll = screen.getByTestId('navigation-route-scroll');
  const composer = screen.getByTestId('conversation-floating-composer-overlay');
  const input = screen.getByTestId('rag-conversation-input');
  try {
    expect(composer).toHaveStyle({ position: 'absolute' });
    expect(within(composer).getByText(disclaimer)).toBeVisible();
    expect(within(scroll).queryByText(disclaimer)).toBeNull();
    await act(async () =>
      Dimensions.set({ window: { ...original, fontScale: 3.12 } }),
    );
    expect(composer).not.toHaveStyle({ position: 'absolute' });
    expect(composer).toHaveStyle({ flexShrink: 0 });
    expect(screen.getByTestId('rag-conversation-input')).toBe(input);
    expect(input).toHaveDisplayValue('Retained draft');
    expect(screen.getByTestId('navigation-route-scroll')).toBe(scroll);
    expect(within(scroll).getByTestId('readable-overview-card')).toBeVisible();
    expect(within(scroll).getByText(disclaimer)).toBeVisible();
    expect(within(composer).queryByText(disclaimer)).toBeNull();
    expect(screen.getAllByText(disclaimer)).toHaveLength(1);
    await fireEvent.changeText(input, 'still editing');
    expect(edit).toHaveBeenCalledWith('still editing');
    await act(async () =>
      Dimensions.set({ window: { ...original, fontScale: 1 } }),
    );
    expect(screen.getByTestId('rag-conversation-input')).toBe(input);
    expect(screen.getByTestId('navigation-route-scroll')).toBe(scroll);
    expect(composer).toHaveStyle({ position: 'absolute' });
    expect(within(composer).getByText(disclaimer)).toBeVisible();
    expect(within(scroll).queryByText(disclaimer)).toBeNull();
  } finally {
    await app.unmount();
    Dimensions.set({ window: original });
  }
});
