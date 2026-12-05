import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState, Dimensions, StyleSheet, View } from 'react-native';
import { MedicalDocumentLibraryHeader } from '../../medicalDocuments/MedicalDocumentLibraryHeader';
import {
  NavigationContentFrameContext,
  type NavigationContentFrame,
} from '../../navigation/navigationContentFrame';
import {
  createNavigationGeometrySnapshot,
  type NavigationGeometrySnapshot,
} from '../../navigation/navigationGeometry';
import { ConversationWorkspace } from '../../ragConversation/ConversationWorkspace';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { OverviewConversationSurface } from '../../routes/overview/OverviewConversationSurface';
import { TitleBlurSurface } from '../TitleBlurSurface';

let mockGeometry: NavigationGeometrySnapshot | null = null;
jest.mock('../../navigation/NavigationGeometryProvider', () => ({
  useNavigationGeometry: () => mockGeometry,
}));
jest.mock('../../assistantAppearance/AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => ({ ready: true }),
}));
jest.mock('../../assistantAppearance/AssistantHeader', () => ({
  AssistantHeader: () => null,
  activityLabel: () => '',
}));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));

const hidden = { includeHiddenElements: true };
const session: ConversationSession = {
  id: 1,
  title: 'Synthetic conversation',
  createdAt: '2035-01-01T00:00:00Z',
  draft: '',
  busy: false,
  error: '',
  messages: [],
  pendingMessage: null,
};
// The Jest RN host supplies this prototype method; the public View type does not.
type Measure = (
  callback: (x: number, y: number, width: number, height: number) => void,
) => void;
const measurable = View as unknown as {
  prototype: { measureInWindow: Measure };
};
const originalWindow = Dimensions.get('window');
const originalPhase = AppState.currentState;
// The workspace measures its columns only while the app is in the foreground.
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = originalPhase;
  mockGeometry = null;
  Dimensions.set({ window: originalWindow });
  jest.restoreAllMocks();
});

// Synthetic geometry: a 960pt hinged two-column content lane, the same lane
// beside an 84pt right control rail, and a 390pt bottom-navigation window.
function contentFrame(width: number, rail: number): NavigationContentFrame {
  const window = { x: 0, y: 0, width, height: 700 };
  const twoColumn = width >= 760;
  mockGeometry = createNavigationGeometrySnapshot({
    windowBounds: window,
    safeAreaInsets: { top: 24, right: 0, bottom: 20, left: 0 },
    reservedRegionsSupported: false,
    reservedRegions: [],
    hasHinge: twoColumn,
  });
  return {
    windowFrame: window,
    viewportFrame: window,
    availableContentFrame: {
      x: 0,
      y: 24,
      width: width - rail,
      height: 656,
    },
    reservedRegions: [],
    side: rail > 0 ? 'right' : 'bottom',
    navigationFrame: null,
  };
}

const screens = {
  'imported medical documents': {
    host: 'medical-document-library-header',
    material: 'medical-document-header-material-frame',
    reach: 52,
    scene: () => (
      <MedicalDocumentLibraryHeader
        title="Synthetic library"
        scrollsWithRows={false}
        onHeight={jest.fn()}
      />
    ),
  },
  'At a Glance': {
    host: 'assistant-floating-profile-frame',
    material: 'assistant-floating-profile-material-frame',
    reach: 40,
    scene: () => (
      <OverviewConversationSurface session={session} composer={null}>
        <View testID="synthetic-dashboard" />
      </OverviewConversationSurface>
    ),
  },
  Conversation: {
    host: 'assistant-floating-profile-frame',
    material: 'assistant-floating-profile-material-frame',
    reach: 40,
    scene: () => (
      <ConversationWorkspace
        session={session}
        sourceActions={{ onOpenSource: jest.fn(), onLinkError: jest.fn() }}
        composer={null}
      >
        <View testID="synthetic-history" />
      </ConversationWorkspace>
    ),
  },
} as const;

describe.each([
  ['960pt two-column', 960, 0],
  ['960pt two-column beside an 84pt right rail', 1044, 84],
  ['390pt single-column', 390, 0],
])('%s window', (_layout, windowWidth, rail) => {
  test.each(Object.keys(screens) as (keyof typeof screens)[])(
    'the %s title blur spans the whole window behind the right controls',
    async name => {
      const { host, material, reach, scene } = screens[name];
      Dimensions.set({
        window: {
          ...originalWindow,
          width: windowWidth,
          height: 700,
          fontScale: 1,
        },
      });
      const frame = contentFrame(windowWidth, rail);
      const lane = frame.availableContentFrame;
      const hostWidth = { current: lane.width };
      jest
        .spyOn(measurable.prototype, 'measureInWindow')
        .mockImplementation(function (
          this: { props?: { testID?: string } },
          callback,
        ) {
          if (this.props?.testID === host)
            callback(lane.x, lane.y, hostWidth.current, 96);
          else callback(lane.x, lane.y, lane.width, lane.height);
        });
      await render(
        <NavigationContentFrameContext.Provider value={frame}>
          {scene()}
        </NavigationContentFrameContext.Provider>,
      );
      const workspace = screen.queryByTestId('conversation-workspace-host');
      if (workspace)
        await fireEvent(workspace, 'layout', {
          nativeEvent: { layout: lane },
        });
      const overlay = screen.queryByTestId('assistant-floating-overlay');
      const columnWidth = overlay
        ? (StyleSheet.flatten(overlay.props.style).width as number | undefined)
        : undefined;
      hostWidth.current = columnWidth ?? lane.width;
      await fireEvent(screen.getByTestId(host), 'layout', {
        nativeEvent: {
          layout: { x: 0, y: 0, width: hostWidth.current, height: 96 },
        },
      });
      const frameView = screen.getByTestId(material, hidden);
      const style = StyleSheet.flatten(frameView.props.style);
      // Window points: the blur runs from the window's left edge to its right
      // edge, through the rail lane and any neighbouring column.
      expect(lane.x + (style.start as number)).toBe(0);
      expect(lane.x + hostWidth.current - (style.end as number)).toBe(
        windowWidth,
      );
      expect(style).toMatchObject({ top: -lane.y, bottom: -reach });
      expect(frameView.props.pointerEvents).toBe('none');
      expect(frameView.props.accessibilityElementsHidden).toBe(true);
      // Content keeps its own column; only the decoration bleeds.
      expect(screen.getByTestId(host)).not.toHaveStyle({ width: windowWidth });
      if (name === 'Conversation' && lane.width === 960) {
        // The profile stays in the activity column beside the transcript.
        expect(columnWidth).toBeCloseTo(lane.width * 0.32);
        expect(screen.getByTestId('conversation-activity-pane')).toBeTruthy();
      }
      // The blur passes behind the whole right rail lane.
      if (rail > 0) expect(style.end).toBeLessThanOrEqual(-rail);
    },
  );
});

// 1044pt window, 960pt lane, 84pt right rail, 24pt top inset.
test.each([
  ['a 600pt title 30pt below the content top', 20, 30, 600, -20, 0],
  ['a full-width title 30pt below the content top', 0, 30, 960, 0, 0],
  ['a full-width title at the content top', 0, 0, 960, 0, -24],
])('%s spans the window width', async (_case, dx, dy, width, start, top) => {
  const frame = contentFrame(1044, 84);
  const lane = frame.availableContentFrame;
  jest
    .spyOn(measurable.prototype, 'measureInWindow')
    .mockImplementation(callback =>
      callback(lane.x + dx, lane.y + dy, width, 66),
    );
  await render(
    <NavigationContentFrameContext.Provider value={frame}>
      <TitleBlurSurface
        testID="host"
        materialFrameTestID="material"
        initialHeight={66}
        reach={52}
        solidBottomInset={40}
      >
        <View />
      </TitleBlurSurface>
    </NavigationContentFrameContext.Provider>,
  );
  await fireEvent(screen.getByTestId('host'), 'layout', {
    nativeEvent: { layout: { x: dx, y: dy, width, height: 66 } },
  });
  // The measured position, not the lane origin, decides the upward reach:
  // only a title at the content top reaches up through the top inset.
  expect(screen.getByTestId('material', hidden)).toHaveStyle({
    start,
    end: -(1044 - dx - width),
    top,
    bottom: -52,
  });
});
