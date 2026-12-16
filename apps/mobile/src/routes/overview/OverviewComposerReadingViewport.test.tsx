import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { Dimensions, Text, View } from 'react-native';
import { NavigationOcclusionContext } from '../../navigation/useNavigationContentInset';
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
    <NavigationOcclusionContext.Provider
      value={{
        placement: 'bottom',
        systemInsets: { top: 0, right: 0, bottom: 34, left: 0 },
        viewportInsets: { top: 0, right: 0, bottom: 0, left: 0 },
        scrollContentInsets: { top: 0, right: 0, bottom: 52, left: 0 },
      }}
    >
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
      </OverviewConversationSurface>
    </NavigationOcclusionContext.Provider>,
  );
  const disclaimer = getRagConversationCopy().disclaimer;
  const scroll = screen.getByTestId('navigation-route-scroll');
  const composer = screen.getByTestId('conversation-floating-composer-overlay');
  const input = screen.getByTestId('rag-conversation-input');
  const frame = within(composer).getByTestId('rag-conversation-composer');
  try {
    expect(composer).toHaveStyle({ position: 'absolute', bottom: 0 });
    expect(frame).toHaveStyle({ paddingBottom: 56 });
    expect(within(composer).queryByText(disclaimer)).toBeNull();
    expect(within(scroll).queryByText(disclaimer)).toBeNull();
    await act(async () =>
      Dimensions.set({ window: { ...original, fontScale: 3.12 } }),
    );
    expect(composer).not.toHaveStyle({ position: 'absolute' });
    expect(composer).toHaveStyle({ flexShrink: 0 });
    expect(frame).toHaveStyle({ paddingBottom: 56 });
    expect(screen.getByTestId('rag-conversation-input')).toBe(input);
    expect(input).toHaveDisplayValue('Retained draft');
    expect(screen.getByTestId('navigation-route-scroll')).toBe(scroll);
    expect(within(scroll).getByTestId('readable-overview-card')).toBeVisible();
    expect(within(scroll).queryByText(disclaimer)).toBeNull();
    expect(within(composer).queryByText(disclaimer)).toBeNull();
    expect(screen.queryByText(disclaimer)).toBeNull();
    await fireEvent.changeText(input, 'still editing');
    expect(edit).toHaveBeenCalledWith('still editing');
    await act(async () =>
      Dimensions.set({ window: { ...original, fontScale: 1 } }),
    );
    expect(screen.getByTestId('rag-conversation-input')).toBe(input);
    expect(screen.getByTestId('navigation-route-scroll')).toBe(scroll);
    expect(composer).toHaveStyle({ position: 'absolute', bottom: 0 });
    expect(frame).toHaveStyle({ paddingBottom: 56 });
    expect(within(composer).queryByText(disclaimer)).toBeNull();
    expect(within(scroll).queryByText(disclaimer)).toBeNull();
  } finally {
    await app.unmount();
    Dimensions.set({ window: original });
  }
});

test('expanded Overview reserves the measured home edge once, below its last widget', async () => {
  const initialWindow = Dimensions.get('window');
  await act(async () =>
    Dimensions.set({ window: { ...initialWindow, fontScale: 1 } }),
  );

  await render(
    <NavigationOcclusionContext.Provider
      value={{
        placement: 'right',
        systemInsets: { top: 0, right: 0, bottom: 34, left: 0 },
        viewportInsets: { top: 0, right: 84, bottom: 0, left: 0 },
        scrollContentInsets: { top: 0, right: 0, bottom: 44, left: 0 },
        contentBottomSafeInset: 20,
      }}
    >
      <OverviewConversationSurface
        session={session}
        composer={
          <ConversationComposer
            value=""
            busy={false}
            onChangeText={jest.fn()}
            onSend={jest.fn()}
            onCancel={jest.fn()}
          />
        }
      >
        <Text testID="last-widget">Synthetic final Overview widget</Text>
      </OverviewConversationSurface>
    </NavigationOcclusionContext.Provider>,
  );
  const frame = screen.getByTestId('rag-conversation-composer');
  const dock = screen.getByTestId('conversation-floating-composer-overlay');
  const scroll = screen.getByTestId('navigation-route-scroll');
  expect(frame).toHaveStyle({ paddingBottom: 20 });
  // Until the overlay is measured, preserve the default shell fallback.
  expect(scroll.props.contentContainerStyle).toEqual(
    expect.arrayContaining([expect.objectContaining({ paddingBottom: 60 })]),
  );
  await fireEvent(dock, 'layout', { nativeEvent: { layout: { height: 88 } } });
  expect(scroll.props.contentContainerStyle).toEqual(
    expect.arrayContaining([expect.objectContaining({ paddingBottom: 8 })]),
  );
  expect(screen.getByTestId('overview-composer-end-clearance')).toHaveStyle({
    height: 88,
  });
  expect(within(scroll).getByTestId('last-widget')).toBeVisible();
});

test.each([390, 480, 860])(
  'centers only the composer in a content lane with %i points',
  async width => {
    const onSend = jest.fn();
    const app = await render(
      <View style={{ width }} testID="synthetic-overview-content-lane">
        <OverviewConversationSurface
          session={session}
          composer={
            <ConversationComposer
              value="Retained draft"
              busy={false}
              onChangeText={jest.fn()}
              onSend={onSend}
              onCancel={jest.fn()}
            />
          }
        >
          <Text testID="dashboard-outside-composer">
            Synthetic overview item
          </Text>
        </OverviewConversationSurface>
      </View>,
    );
    try {
      const lane = screen.getByTestId('synthetic-overview-content-lane');
      const dock = within(lane).getByTestId(
        'conversation-floating-composer-overlay',
      );
      const column = within(dock).getByTestId(
        'conversation-composer-content-column',
      );
      expect(dock).toHaveStyle({
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
      });
      expect(column).toHaveStyle({
        width: '100%',
        alignSelf: 'center',
        maxWidth: 720,
      });
      expect(
        within(column).getByTestId('rag-conversation-input'),
      ).toHaveDisplayValue('Retained draft');
      expect(
        within(column).queryByTestId('dashboard-outside-composer'),
      ).toBeNull();
      expect(
        within(lane).getByTestId('dashboard-outside-composer'),
      ).toBeVisible();
      await fireEvent.press(
        within(column).getByLabelText(getRagConversationCopy().send),
      );
      expect(onSend).toHaveBeenCalledTimes(1);
    } finally {
      await app.unmount();
    }
  },
);
