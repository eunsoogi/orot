import '../../../test-support/mocks/focusedNavigator';
import '../../../test-support/mocks/safeArea';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions, StyleSheet, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { useFloatingSettingsLayout } from '../../layout/floatingSettingsInset';
import { NavigationGlassFallbackSurface } from '../../navigation/NavigationGlassFallbackSurface';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import { createNavigationRootTabs } from '../../navigation/rootTabs';
import { useNavigationContentFrame } from '../../navigation/navigationContentFrame';
import { leftSplitGeometry } from '../../navigation/testSupport/navigationSplitGeometry';
import { openGeometry } from '../../navigation/testSupport/navigationOpenGeometry';
import type { NavigationGeometryPayload } from '../../navigation/navigationGeometry';
import { ConversationWorkspace } from '../../ragConversation/ConversationWorkspace';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { OverviewConversationSurface } from '../../routes/overview/OverviewConversationSurface';

jest.mock('../AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => ({
    ready: true,
    value: { name: '합성 긴 비서 이름', avatar: 'neutral' },
    edit: jest.fn(),
  }),
}));

const idle = {
  id: 1,
  title: '합성 대화',
  createdAt: '2035-01-01T00:00:00Z',
  draft: '',
  busy: false,
  error: '',
  messages: [],
  pendingMessage: null,
} satisfies ConversationSession;
const working = {
  ...idle,
  busy: true,
  pendingMessage: {
    id: 8,
    activity: '',
    content: '',
    initialResponse: { callId: 'synthetic-opening', text: '합성 진행 안내' },
  },
  requestActivity: { sessionId: 1, requestId: 8, stage: 'streaming' },
} satisfies ConversationSession;

const rightSplit = {
  ...leftSplitGeometry,
  navigationSide: 'right',
  safeAreaInsets: { ...leftSplitGeometry.safeAreaInsets, right: 84 },
  reservedRegions: [
    ...leftSplitGeometry.reservedRegions,
    openGeometry.reservedRegions[2]!,
  ].map((region, index) =>
    index === 2 ? { ...region, frame: { ...region.frame, x: 385 } } : region,
  ),
} satisfies NavigationGeometryPayload;

const compactInteriorLens = {
  windowBounds: { x: 0, y: 0, width: 320, height: 669 },
  navigationSide: 'bottom',
  reservedRegionsSupported: true,
  safeAreaInsets: { top: 0, left: 0, right: 0, bottom: 0 },
  reservedRegions: [
    {
      id: 'interior-active-occlusion',
      kind: 'occlusion',
      isActive: true,
      frame: { x: 230, y: 6, width: 60, height: 50 },
      margins: { top: 0, left: 0, right: 0, bottom: 0 },
    },
  ],
} satisfies NavigationGeometryPayload;
const severeRightLens = {
  ...rightSplit,
  reservedRegions: rightSplit.reservedRegions.map((region, index) =>
    index === 2
      ? { ...region, frame: { x: 243, y: 0, width: 226, height: 124 } }
      : region,
  ),
} satisfies NavigationGeometryPayload;

const crossingLens = {
  ...severeRightLens,
  reservedRegions: severeRightLens.reservedRegions.map((region, index) =>
    index === 2
      ? { ...region, frame: { x: 223, y: 0, width: 246, height: 124 } }
      : region,
  ),
} satisfies NavigationGeometryPayload;

function LaneEvidence() {
  const frame = useNavigationContentFrame();
  const { inset } = useFloatingSettingsLayout();
  return (
    <View
      testID="synthetic-profile-lane"
      accessibilityLabel={JSON.stringify({
        side: frame?.side,
        width: frame?.availableContentFrame.width,
        inset,
      })}
    />
  );
}

/** Model the mounted axis with layout constraints, not a claim about UIKit pixels. */
function mountedProfileOffset() {
  const column = StyleSheet.flatten(
    screen.getByTestId('assistant-profile-content-column').props.style,
  );
  const start =
    column.paddingStart ?? column.paddingLeft ?? column.paddingHorizontal ?? 0;
  const end =
    column.paddingEnd ?? column.paddingRight ?? column.paddingHorizontal ?? 0;
  return { offset: (start - end) / 2, maxWidth: column.maxWidth };
}

test.each([
  ['compact', undefined, 320],
  ['left', { ...leftSplitGeometry, navigationSide: 'left' }, 469],
  ['right', rightSplit, 469],
  ['interior-lens', compactInteriorLens, 320],
  ['deep-right-lens', severeRightLens, 469],
  ['crossing-lens', crossingLens, 469],
  ['wide', { ...openGeometry, navigationSide: 'right' }, 951],
] as const)(
  'Overview active profile shares its reply axis in %s while keeping the real gear',
  async (_name, geometry, width) => {
    const window = Dimensions.get('window');
    Dimensions.set({
      window: { ...window, width, height: 669, fontScale: 2.4 },
    });
    const controller = createNavigationController('main');
    const scene = (session: ConversationSession) => (
      <SafeAreaInsetsContext.Provider
        value={{ top: 0, left: 0, right: 0, bottom: 0 }}
      >
        <NavigationRouteAdapter
          controller={controller}
          compactChrome
          surface={NavigationGlassFallbackSurface}
          rootTabs={() => createNavigationRootTabs('overview', jest.fn())}
        >
          {() => (
            <OverviewConversationSurface
              session={session}
              composer={null}
              mayShowReply
            >
              <LaneEvidence />
            </OverviewConversationSurface>
          )}
        </NavigationRouteAdapter>
      </SafeAreaInsetsContext.Provider>
    );
    const ui = await render(scene(working));
    try {
      if (geometry)
        await fireEvent(
          screen.getByTestId('navigation-window-geometry-sensor', {
            includeHiddenElements: true,
          }),
          'geometryChange',
          { nativeEvent: geometry },
        );
      expect(screen.getByTestId('assistant-profile-artwork')).toBeVisible();
      expect(screen.getByTestId('assistant-profile-label')).toBeVisible();
      expect(screen.getByTestId('assistant-current-activity')).toBeVisible();
      expect(
        screen.getByTestId('overview-assistant-reply-tail', {
          includeHiddenElements: true,
        }),
      ).toHaveStyle({ alignSelf: 'center' });
      expect(
        screen.getByTestId('assistant-floating-reply-accessory'),
      ).toHaveStyle({ alignItems: 'center' });
      expect(screen.getByTestId('assistant-floating-identity')).toHaveStyle({
        alignItems: 'center',
      });
      const { offset, maxWidth } = mountedProfileOffset();
      const lane = JSON.parse(
        screen.getByTestId('synthetic-profile-lane').props.accessibilityLabel,
      );
      expect(lane.inset).toBeGreaterThan(0);
      if (_name === 'left' || _name === 'right') expect(lane.side).toBe(_name);
      expect(offset).toBe(0);
      if (_name === 'compact' || _name === 'right')
        expect(maxWidth).toBeLessThan(280);
      expect(screen.getAllByTestId('navigation-tab-settings')).toHaveLength(1);
      const usableWidth = lane.width ?? width;
      const identityWidth = Math.min(280, maxWidth, usableWidth);
      const vertical =
        _name === 'interior-lens' ||
        _name === 'deep-right-lens' ||
        _name === 'crossing-lens';
      expect(identityWidth).toBeGreaterThanOrEqual(96);
      expect(
        screen.getByTestId('assistant-floating-profile-frame'),
      ).toHaveStyle({
        paddingTop: _name === 'crossing-lens' ? 132 : vertical ? 60 : 8,
      });
      if (vertical) {
        // Keep the real floating gear at its prior top and above the full avatar target.
        expect(screen.getByTestId('navigation-floating-settings')).toHaveStyle({
          top: 8,
        });
      } else {
        expect((usableWidth - identityWidth) / 2).toBeGreaterThanOrEqual(
          lane.inset - 0.01,
        );
      }
      await ui.rerender(scene(idle));
      expect(
        screen.queryByTestId('assistant-floating-reply-accessory'),
      ).toBeNull();
      expect(mountedProfileOffset()).toEqual({ offset, maxWidth });
      await ui.rerender(scene({ ...idle, error: '합성 실패 안내' }));
      expect(
        screen.getByTestId('overview-assistant-reply-tail', {
          includeHiddenElements: true,
        }),
      ).toHaveStyle({ alignSelf: 'center' });
      expect(mountedProfileOffset()).toEqual({ offset, maxWidth });
    } finally {
      await ui.unmount();
      Dimensions.set({ window });
    }
  },
);

test('Conversation keeps the shared identity centered in its own workspace lane', async () => {
  const app = await render(
    <ConversationWorkspace
      session={idle}
      sourceActions={{ onOpenSource: jest.fn(), onLinkError: jest.fn() }}
    >
      <View testID="synthetic-conversation-body" />
    </ConversationWorkspace>,
  );
  expect(
    screen.getByTestId('assistant-floating-overlay').props.style,
  ).toBeDefined();
  expect(mountedProfileOffset().offset).toBe(0);
  expect(screen.getByTestId('assistant-floating-identity')).toBeVisible();
  expect(screen.getByTestId('synthetic-conversation-body')).toBeVisible();
  await app.unmount();
});
