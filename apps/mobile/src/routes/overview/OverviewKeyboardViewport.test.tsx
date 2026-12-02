import { fireEvent, render, screen } from '@testing-library/react-native';
import { Text, View } from 'react-native';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import { NavigationViewport } from '../../navigation/NavigationViewport';
import { dividedGeometry } from '../../navigation/__fixtures__/navigationOpenGeometry';
import { ConversationComposer } from '../../ragConversation/ConversationComposer';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { OverviewConversationSurface } from './OverviewConversationSurface';

const session: ConversationSession = {
  id: 1,
  title: 'Overview',
  createdAt: '2026-01-01T00:00:00Z',
  draft: 'Retained draft',
  pendingMessage: null,
  busy: false,
  error: '',
  messages: [],
};
const keyboard = { x: 0, y: 600, width: 1000, height: 300 };

test.each(['right', 'bottom'] as const)(
  'the stock Overview respects guide-only keyboard updates in %s navigation',
  async navigationSide => {
    await render(
      <NavigationGeometryProvider>
        <NavigationViewport childHandlesSafeArea actionBar={<View />}>
          <OverviewConversationSurface
            session={session}
            composer={
              <ConversationComposer
                value={session.draft}
                busy={false}
                compact={navigationSide === 'bottom'}
                onChangeText={jest.fn()}
                onSend={jest.fn()}
                onCancel={jest.fn()}
              />
            }
          >
            <Text testID="reading-tail">Last overview item</Text>
          </OverviewConversationSurface>
        </NavigationViewport>
      </NavigationGeometryProvider>,
    );
    const sensor = screen.getByTestId('navigation-window-geometry-sensor');
    const viewport = screen.getByTestId('navigation-visible-viewport');
    const surface = screen.getByTestId('assistant-floating-surface');
    const composer = screen.getByTestId('rag-conversation-composer');
    const rightRailPadding = (paddingBottom: number) => {
      if (navigationSide === 'right')
        expect(composer).toHaveStyle({ paddingBottom });
    };
    const input = screen.getByTestId('rag-conversation-input');
    const scroll = screen.getByTestId('navigation-route-scroll');
    const geometry = { ...dividedGeometry, navigationSide };
    const layout = (height: number) =>
      fireEvent(viewport, 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width: 1000, height } },
      });
    const native = (
      keyboardFrame?: typeof keyboard,
      windowBounds = geometry.windowBounds,
    ) =>
      fireEvent(sensor, 'geometryChange', {
        nativeEvent: {
          ...geometry,
          windowBounds,
          dockedKeyboardFrame: keyboardFrame,
        },
      });

    await native();
    await layout(900);
    expect(surface).not.toHaveStyle({ marginBottom: 300 });
    rightRailPadding(30);

    // UIKit's guide reports a docked keyboard while the JS host is still full height.
    await native(keyboard);
    expect(surface).toHaveStyle({ marginBottom: 300 });
    rightRailPadding(4);

    // A delayed resize must consume the same overlap instead of deducting it twice.
    await layout(720);
    expect(surface).toHaveStyle({ marginBottom: 120 });
    rightRailPadding(4);
    await layout(600);
    expect(surface).not.toHaveStyle({ marginBottom: 300 });
    expect(surface).not.toHaveStyle({ marginBottom: 120 });
    rightRailPadding(4);

    await native();
    await layout(900);
    rightRailPadding(30);
    await native({ ...keyboard, x: 1000 });
    expect(surface).not.toHaveStyle({ marginBottom: 300 });
    rightRailPadding(30);
    await native(keyboard);
    expect(surface).toHaveStyle({ marginBottom: 300 });
    rightRailPadding(4);

    // A new native window epoch must release a prior frame, not transfer its margin.
    const rebound = { ...geometry.windowBounds, y: 100, height: 800 };
    await native(undefined, rebound);
    expect(surface).not.toHaveStyle({ marginBottom: 300 });
    rightRailPadding(30);
    await native({ ...keyboard, y: 650, height: 250 }, rebound);
    expect(surface).toHaveStyle({ marginBottom: 250 });
    rightRailPadding(4);
    await native(undefined, rebound);
    expect(surface).not.toHaveStyle({ marginBottom: 250 });
    rightRailPadding(30);
    expect(screen.getByTestId('rag-conversation-input')).toBe(input);
    expect(input).toHaveDisplayValue(session.draft);
    expect(screen.getByTestId('navigation-route-scroll')).toBe(scroll);
    expect(screen.getByTestId('reading-tail')).toBeVisible();
  },
);
