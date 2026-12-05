import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import {
  AppState,
  Dimensions,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import { MedicalDocumentSourceLibrary } from '../../medicalDocuments/MedicalDocumentSourceView';
import type { MedicalDocumentSourceRecord } from '../../medicalDocuments/medicalDocumentImportService';
import {
  NavigationContentFrameContext,
  resolveNavigationContentFrame,
  type NavigationContentFrame,
} from '../../navigation/navigationContentFrame';
import {
  createNavigationGeometrySnapshot,
  type NavigationGeometrySnapshot,
} from '../../navigation/navigationGeometry';
import { resolveNavigationRootLayout } from '../../navigation/navigationRootLayout';
import { ConversationWorkspace } from '../../ragConversation/ConversationWorkspace';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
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
type Measure = (
  callback: (x: number, y: number, width: number, height: number) => void,
) => void;
type Host = { props?: { testID?: string } };
const measurable = View as unknown as {
  prototype: { measureInWindow: Measure };
};
const originalWindow = Dimensions.get('window');
const originalPhase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = originalPhase;
  mockGeometry = null;
  Dimensions.set({ window: originalWindow });
  jest.restoreAllMocks();
});

// 1044pt window, 960pt lane, 84pt right rail, 24pt top inset (synthetic).
function railFrame(): NavigationContentFrame {
  const window = { x: 0, y: 0, width: 1044, height: 700 };
  return {
    windowFrame: window,
    viewportFrame: window,
    availableContentFrame: { x: 0, y: 24, width: 960, height: 656 },
    reservedRegions: [],
    side: 'right',
    navigationFrame: null,
  };
}
const windowEnd = (
  frame: { props: { style?: unknown } },
  hostX: number,
  hostWidth: number,
) =>
  hostX +
  hostWidth -
  (StyleSheet.flatten(frame.props.style as ViewStyle)?.end as number);

test.each([
  ['a 600pt title 30pt below the content top', 20, 30, 600, -20, 0],
  ['a full-width title 30pt below the content top', 0, 30, 960, 0, 0],
  ['a full-width title at the content top', 0, 0, 960, 0, -24],
])('%s spans the window width', async (_case, dx, dy, width, start, top) => {
  const frame = railFrame();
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
  // The measured position, not the lane origin, decides the upward reach.
  expect(screen.getByTestId('material', hidden)).toHaveStyle({
    start,
    end: -(1044 - dx - width),
    top,
    bottom: -52,
  });
});

test('a Conversation workspace moved below an upper obstruction does not reach up', async () => {
  const window = { x: 0, y: 0, width: 1044, height: 700 };
  Dimensions.set({
    window: { ...originalWindow, width: 1044, height: 700, fontScale: 2 },
  });
  mockGeometry = createNavigationGeometrySnapshot({
    windowBounds: window,
    safeAreaInsets: { top: 24, right: 84, bottom: 20, left: 0 },
    hasHinge: true,
    reservedRegionsSupported: true,
    reservedRegions: [
      {
        id: 'synthetic',
        kind: 'occlusion',
        isActive: true,
        frame: { x: 0, y: 24, width: 1044, height: 30 },
        margins: { left: 0, right: 0, top: 0, bottom: 0 },
      },
    ],
    navigationSide: 'right',
    navigationFrame: { x: 960, y: 0, width: 84, height: 700 },
  });
  const frame = resolveNavigationContentFrame(
    mockGeometry,
    resolveNavigationRootLayout(mockGeometry),
  )!;
  const lane = frame.availableContentFrame;
  jest
    .spyOn(measurable.prototype, 'measureInWindow')
    .mockImplementation(function (this: Host, callback) {
      if (this.props?.testID === 'conversation-workspace-host')
        callback(lane.x, lane.y, lane.width, lane.height);
      else callback(lane.x, lane.y + 30, lane.width, 96);
    });
  await render(
    <NavigationContentFrameContext.Provider value={frame}>
      <ConversationWorkspace
        session={session}
        composer={null}
        sourceActions={{ onOpenSource: jest.fn(), onLinkError: jest.fn() }}
      >
        <View />
      </ConversationWorkspace>
    </NavigationContentFrameContext.Provider>,
  );
  await fireEvent(screen.getByTestId('conversation-workspace-host'), 'layout', {
    nativeEvent: { layout: lane },
  });
  const workspace = screen.getByTestId('assistant-floating-surface').parent!;
  expect(StyleSheet.flatten(workspace.props.style).marginTop).toBe(30);
  await fireEvent(
    screen.getByTestId('assistant-floating-profile-frame'),
    'layout',
    {
      nativeEvent: { layout: { x: 0, y: 0, width: lane.width, height: 96 } },
    },
  );
  const materials = screen.getAllByTestId(
    'assistant-floating-profile-material-frame',
    hidden,
  );
  expect(materials).toHaveLength(1);
  expect(materials[0]).toHaveStyle({ top: 0, end: -84, bottom: -40 });
});

test('the large-text medical document title keeps one blur outside the clipping scroll', async () => {
  Dimensions.set({
    window: { ...originalWindow, width: 1044, height: 700, fontScale: 2 },
  });
  const frame = railFrame();
  const lane = frame.availableContentFrame;
  jest
    .spyOn(measurable.prototype, 'measureInWindow')
    .mockImplementation(callback => callback(lane.x, lane.y, lane.width, 120));
  const documents: MedicalDocumentSourceRecord[] = [
    {
      id: 'synthetic-0',
      sourceKind: 'medical_document',
      title: 'Synthetic document.pdf',
      ingestedAt: '2035-01-01T00:00:00Z',
      contentHash: 'sha256:' + 'a'.repeat(64),
      provenance: { origin: 'imported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
    },
  ];
  await render(
    <NavigationContentFrameContext.Provider value={frame}>
      <MedicalDocumentSourceLibrary
        documents={documents}
        loading={false}
        message={null}
        onOpenDocument={jest.fn()}
      />
    </NavigationContentFrameContext.Provider>,
  );
  const scroll = screen.getByTestId('medical-document-library-scroll');
  const title = within(scroll).getByTestId('medical-document-library-header');
  await fireEvent(title, 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: lane.width, height: 120 } },
  });
  const materials = screen.getAllByTestId(
    'medical-document-header-material-frame',
    hidden,
  );
  // One shared blur, outside the scroll view that clips at the column edge.
  expect(materials).toHaveLength(1);
  expect(scroll).not.toContainElement(materials[0]);
  const layer = screen.getByTestId('medical-document-scrolling-material');
  expect(layer).toContainElement(materials[0]);
  expect(layer.props.pointerEvents).toBe('box-none');
  expect(materials[0].props.pointerEvents).toBe('none');
  // Only the material follows the heading's native scroll offset.
  expect(StyleSheet.flatten(materials[0].props.style).transform).toBeDefined();
  await fireEvent(materials[0].parent!, 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: lane.width, height: 120 } },
  });
  const material = screen.getByTestId(
    'medical-document-header-material-frame',
    hidden,
  );
  expect(material).toHaveStyle({ start: 0, top: -24, bottom: -52 });
  expect(windowEnd(material, lane.x, lane.width)).toBe(1044);
  // Behind the scroll: the heading and rows draw above the material.
  const library = screen.getByTestId('medical-document-source-library');
  expect(library.children.indexOf(layer)).toBeLessThan(
    library.children.indexOf(scroll),
  );
});
