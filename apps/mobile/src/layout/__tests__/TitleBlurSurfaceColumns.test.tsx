import { fireEvent, render, screen } from '@testing-library/react-native';
import { View } from 'react-native';
import { FloatingAssistantSurface } from '../../assistantAppearance/FloatingAssistantSurface';
import {
  NavigationContentFrameContext,
  resolveNavigationContentFrame,
} from '../../navigation/navigationContentFrame';
import { createNavigationGeometrySnapshot } from '../../navigation/navigationGeometry';
import { resolveNavigationRootLayout } from '../../navigation/navigationRootLayout';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';

jest.mock('../../assistantAppearance/AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => ({ ready: true }),
}));
jest.mock('../../assistantAppearance/AssistantHeader', () => ({
  AssistantHeader: () => null,
  activityLabel: () => '',
}));

const session = { id: 1 } as ConversationSession;
// The Jest RN host supplies this prototype method; the public View type does not.
const measurable = View as unknown as {
  prototype: {
    measureInWindow: (
      callback: (x: number, y: number, width: number, height: number) => void,
    ) => void;
  };
};

function contentFrame(width: number) {
  const windowBounds = { x: 0, y: 0, width, height: 700 };
  const geometry = createNavigationGeometrySnapshot({
    windowBounds,
    safeAreaInsets: { top: 24, right: 0, bottom: 20, left: 0 },
    reservedRegionsSupported: false,
    reservedRegions: [],
  });
  const frame = resolveNavigationContentFrame(
    geometry,
    resolveNavigationRootLayout(geometry),
  );
  if (!frame) throw new Error('Synthetic content frame is missing');
  return frame;
}

test.each([
  ['wide two-column', 960, 307.2],
  ['narrow one-column', 390, undefined],
])(
  'the %s profile blur keeps the profile column width',
  async (_layout, windowWidth, identityWidth) => {
    const frame = contentFrame(windowWidth);
    const lane = frame.availableContentFrame;
    const width = identityWidth ?? lane.width;
    const measure = jest
      .spyOn(measurable.prototype, 'measureInWindow')
      .mockImplementation(callback => callback(lane.x, lane.y, width, 96));
    try {
      await render(
        <NavigationContentFrameContext.Provider value={frame}>
          <FloatingAssistantSurface
            session={session}
            identityWidth={identityWidth}
          >
            <View testID="synthetic-transcript" />
          </FloatingAssistantSurface>
        </NavigationContentFrameContext.Provider>,
      );
      const profile = screen.getByTestId('assistant-floating-profile-frame');
      await fireEvent(profile, 'layout', {
        nativeEvent: { layout: { x: 0, y: 0, width, height: 96 } },
      });
      const material = screen.getByTestId(
        'assistant-floating-profile-material-frame',
        { includeHiddenElements: true },
      );
      // The column keeps its own edges; only the top reaches the window edge
      // and the bottom still feathers 40pt into the transcript.
      expect(material).toHaveStyle({
        start: 0,
        end: 0,
        top: -lane.y,
        bottom: -40,
      });
      expect(
        screen.getByTestId('assistant-floating-profile-material', {
          includeHiddenElements: true,
        }),
      ).toHaveProp('taperedMaterialHeight', 96 + 40);
      if (identityWidth !== undefined) {
        // The conversation column beside the profile stays uncovered.
        expect(material).not.toHaveStyle({ end: width - windowWidth });
        expect(screen.getByTestId('assistant-floating-overlay')).toHaveStyle({
          width: identityWidth,
        });
        expect(measure).toHaveBeenCalled();
      }
    } finally {
      measure.mockRestore();
    }
  },
);
