import '../../../test-support/mocks/focusedRoute';
import { FloatingSettingsInsetContext } from '../../layout/floatingSettingsInset';
import { useFloatingIdentityInset } from '../FloatingIdentityInset';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text, View } from 'react-native';
import { OverviewFloatingProfileReply } from '../../routes/overview/OverviewFloatingProfileReply';
import { FloatingAssistantSurface } from '../FloatingAssistantSurface';
import {
  NavigationContentFrameContext,
  resolveNavigationContentFrame,
} from '../../navigation/navigationContentFrame';
import { createNavigationGeometrySnapshot } from '../../navigation/navigationGeometry';
import { resolveNavigationRootLayout } from '../../navigation/navigationRootLayout';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
let mockReady = true;
jest.mock('../AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => ({
    ready: mockReady,
    value: { name: '합성 테스트용으로 길게 만든 도우미 이름' },
    edit: jest.fn(),
  }),
}));
jest.mock('../AppearanceEditor', () => ({ AvatarSymbol: () => null }));
function Transcript() {
  const inset = useFloatingIdentityInset();
  return <View testID="transcript" style={{ paddingTop: inset }} />;
}
const session = { id: 1 } as ConversationSession;
test('measures only the floating group and leaves one independent transcript surface', async () => {
  await render(
    <FloatingAssistantSurface session={session}>
      <Transcript />
    </FloatingAssistantSurface>,
  );
  const overlay = screen.getByTestId('assistant-floating-overlay');
  expect(overlay).toHaveStyle({
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
  });
  expect(overlay.props.pointerEvents).toBe('box-none');
  const profile = screen.getByTestId('assistant-floating-profile-frame');
  await fireEvent(profile, 'layout', {
    nativeEvent: { layout: { height: 96 } },
  });
  expect(screen.getByTestId('transcript')).toHaveStyle({
    paddingTop: 96,
  });
  await fireEvent(profile, 'layout', {
    nativeEvent: { layout: { height: 64 } },
  });
  expect(screen.getByTestId('transcript')).toHaveStyle({
    paddingTop: 64,
  });
});
test('does not reserve a blank floating area before saved preferences are ready', async () => {
  mockReady = false;
  await render(
    <FloatingAssistantSurface session={session}>
      <Text>History</Text>
    </FloatingAssistantSurface>,
  );
  expect(screen.queryByTestId('assistant-floating-overlay')).toBeNull();
  expect(screen.getByText('History')).toBeTruthy();
  mockReady = true;
});

test('removes only decorative top padding for a safely reserved top indicator', async () => {
  function workshop(top: boolean) {
    const windowBounds = { x: 0, y: 0, width: 466, height: 678 };
    const geometry = createNavigationGeometrySnapshot({
      windowBounds,
      safeAreaInsets: { top: 52, right: 0, bottom: 34, left: 0 },
      reservedRegionsSupported: false,
      reservedRegions: [],
      systemTopBarFrame: top ? { ...windowBounds, height: 34 } : undefined,
    });
    const frame = resolveNavigationContentFrame(
      geometry,
      resolveNavigationRootLayout(geometry),
    );
    expect(frame?.availableContentFrame.y).toBe(52);
    return (
      <NavigationContentFrameContext.Provider value={frame}>
        <FloatingAssistantSurface session={session}>
          <Transcript />
        </FloatingAssistantSurface>
      </NavigationContentFrameContext.Provider>
    );
  }
  const surface = await render(workshop(false));
  expect(screen.getByTestId('assistant-floating-profile-frame')).toHaveStyle({
    paddingTop: 8,
    paddingBottom: 8,
  });
  await surface.rerender(workshop(true));
  const overlay = screen.getByTestId('assistant-floating-overlay');
  expect(overlay).toHaveStyle({ top: 0 });
  expect(screen.getByTestId('assistant-floating-profile-frame')).toHaveStyle({
    paddingTop: 0,
    paddingBottom: 8,
  });
  expect(overlay.props.pointerEvents).toBe('box-none');
  await surface.rerender(workshop(false));
  expect(screen.getByTestId('assistant-floating-profile-frame')).toHaveStyle({
    paddingTop: 8,
    paddingBottom: 8,
  });
  expect(screen.getAllByTestId('transcript')).toHaveLength(1);
});

test.each([320, 860])(
  'keeps a passive reply after the profile and outside the scroll reservation at width %s',
  async width => {
    const working = {
      ...session,
      pendingMessage: { id: 8, activity: '', content: '' },
      requestActivity: {
        sessionId: 1,
        requestId: 8,
        stage: 'streaming',
      } as const,
    };
    const content = (reply?: React.ReactNode) => (
      <View style={{ width }}>
        <FloatingAssistantSurface session={working} reply={reply}>
          <Transcript />
        </FloatingAssistantSurface>
      </View>
    );
    const app = await render(content());
    const overlay = screen.getByTestId('assistant-floating-overlay');
    const profile = screen.getByTestId('assistant-floating-profile-frame');
    await fireEvent(profile, 'layout', {
      nativeEvent: { layout: { height: 68 } },
    });
    const transcript = screen.getByTestId('transcript');
    await app.rerender(
      content(<OverviewFloatingProfileReply text="Synthetic reply" />),
    );
    const accessory = screen.getByTestId('assistant-floating-reply-accessory');
    expect(overlay.children).toEqual([profile, accessory]);
    const label = screen.getByTestId('assistant-profile-label');
    const column = screen.getByTestId('assistant-profile-content-column');
    expect(profile).toContainElement(column);
    expect(column).toHaveStyle({
      alignSelf: 'center',
      width: '100%',
      maxWidth: 720,
    });
    expect(column).toContainElement(label);
    expect(column).not.toContainElement(
      screen.getByTestId('assistant-floating-profile-material-frame', {
        includeHiddenElements: true,
      }),
    );
    expect(label).toContainElement(
      screen.getByTestId('assistant-current-activity'),
    );
    expect(accessory).not.toHaveStyle({ position: 'absolute' });
    expect(accessory.props.pointerEvents).toBe('none');
    expect(profile).toHaveStyle({ paddingBottom: 8 });
    const bubble = screen.getByTestId('overview-assistant-reply-bubble');
    expect(bubble).toHaveStyle({ marginTop: 4 });
    expect(bubble).toContainElement(
      screen.getByTestId('overview-assistant-reply-tail', {
        includeHiddenElements: true,
      }),
    );
    expect(accessory).toContainElement(screen.getByText('Synthetic reply'));
    expect(transcript).toHaveStyle({ paddingTop: 68 });
    await fireEvent(profile, 'layout', {
      nativeEvent: { layout: { height: 145 } },
    });
    expect(transcript).toHaveStyle({ paddingTop: 145 });
    expect(overlay.children).toEqual([profile, accessory]);
    expect(transcript).not.toContainElement(accessory);
    expect(screen.getByTestId('transcript')).toBe(transcript);
  },
);

test('reports exact reply space after measured surface, full profile and dock', async () => {
  const onReplyViewport = jest.fn();
  const surface = (dock: number) => (
    <FloatingAssistantSurface
      session={session}
      replyBottomClearance={dock}
      onReplyViewport={onReplyViewport}
    >
      <Transcript />
    </FloatingAssistantSurface>
  );
  const app = await render(surface(70));
  expect(onReplyViewport).toHaveBeenLastCalledWith(null);
  await fireEvent(screen.getByTestId('assistant-floating-surface'), 'layout', {
    nativeEvent: { layout: { height: 380 } },
  });
  await fireEvent(
    screen.getByTestId('assistant-floating-profile-frame'),
    'layout',
    {
      nativeEvent: { layout: { height: 170 } },
    },
  );
  expect(onReplyViewport).toHaveBeenLastCalledWith(140);
  await app.rerender(surface(180));
  expect(onReplyViewport).toHaveBeenLastCalledWith(30);
});

test.each([
  [320, 200],
  [860, 720],
] as const)(
  'only the profile hit lane yields beside a floating gear at width %s',
  async (width, expected) => {
    const geometry = createNavigationGeometrySnapshot({
      windowBounds: { x: 0, y: 0, width, height: 680 },
      safeAreaInsets: { top: 0, left: 0, right: 0, bottom: 0 },
      reservedRegionsSupported: true,
      reservedRegions: [],
    });
    const frame = resolveNavigationContentFrame(
      geometry,
      resolveNavigationRootLayout(geometry),
    );
    await render(
      <NavigationContentFrameContext.Provider value={frame}>
        <FloatingSettingsInsetContext.Provider value={60}>
          <FloatingAssistantSurface session={session}>
            <Transcript />
          </FloatingAssistantSurface>
        </FloatingSettingsInsetContext.Provider>
      </NavigationContentFrameContext.Provider>,
    );
    await fireEvent(
      screen.getByTestId('assistant-floating-profile-frame'),
      'layout',
      {
        nativeEvent: { layout: { height: 68 } },
      },
    );
    const column = screen.getByTestId('assistant-profile-content-column');
    const style = StyleSheet.flatten(column.props.style);
    expect(style.maxWidth).toBe(expected);
    expect(style.paddingEnd).toBeUndefined();
    expect(style.paddingStart).toBeUndefined();
    expect(screen.getByTestId('assistant-profile-label')).toBeVisible();
    expect(screen.getByTestId('transcript')).toHaveStyle({ paddingTop: 68 });
  },
);
