import '../../../test-support/mocks/safeArea';
import '../../../test-support/mocks/conversationExecution';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { DailyReportSourceSheetScopeProvider } from '../../aiFeatures/integration/DailyReportSourceSheetScope';
import {
  firstShortModal,
  modalWindowSensorID,
  tallModalPresenter,
} from '../../layout/testSupport/firstShortModalGeometryFixture';
import * as nativeBounds from '../../layout/measureModalScrollCloseFrames';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import { ConversationLocalFileSources } from '../ConversationLocalFileSources';
import { mockDirectPhotoAppState } from '../testSupport/mockDirectPhotoAppState';

const closeID = 'conversation-personal-source-close';
const escapeID = 'conversation-personal-source-close-escape';
const sheetID = 'conversation-personal-source-sheet';
const bounds = {
  rootSize: { width: 880, height: 760 },
  leading: { x: 20, y: 34, width: 840, height: 32 },
  clip: { x: 20, y: 82, width: 840, height: 98 },
  content: { x: 20, y: 82, width: 840, height: 98 },
};

test.each(['left', 'right'] as const)(
  'a current local file owns its sole measured Close while loading and unavailable (%s)',
  async side => {
    const state = mockDirectPhotoAppState();
    const measure = jest
      .spyOn(nativeBounds, 'measureModalInlineCloseFrames')
      .mockImplementation((root, body, heading, publish) => {
        expect(root).toBeTruthy();
        expect(body).toBeTruthy();
        expect(heading).toBeTruthy();
        publish(bounds);
      });
    const current = () => true;
    const subscribe = () => () => {};
    const owner = Object.assign(current, {
      route: { isCurrent: current, subscribe },
    });
    let settle!: () => void;
    const open = jest.fn(
      (_signal: AbortSignal) =>
        new Promise<undefined>(resolve => {
          settle = () => resolve(undefined);
        }),
    );
    const source = { isPdf: true, current, subscribe, open };
    const tree = (mounted: boolean) => (
      <NavigationGeometryProvider>
        <DailyReportSourceSheetScopeProvider owner={owner}>
          {mounted && <ConversationLocalFileSources source={source} />}
        </DailyReportSourceSheetScopeProvider>
      </NavigationGeometryProvider>
    );
    try {
      const view = await render(tree(false));
      await fireEvent(
        screen.getByTestId(modalWindowSensorID, {
          includeHiddenElements: true,
        }),
        'geometryChange',
        { nativeEvent: tallModalPresenter(side) },
      );
      await view.rerender(tree(true));
      await fireEvent.press(
        screen.getByTestId('conversation-local-file-source'),
      );
      const sheet = screen.getByTestId(sheetID);
      expect(sheet).toHaveProp('presentationStyle', 'overFullScreen');
      expect(sheet).toHaveProp('allowSwipeDismissal', false);
      const sensor = within(sheet).getByTestId(modalWindowSensorID, {
        includeHiddenElements: true,
      });
      await fireEvent(sensor, 'geometryChange', {
        nativeEvent: firstShortModal(side),
      });
      expect(screen.getByTestId('ai-feature-source-loading')).toBeVisible();
      expect(screen.getByTestId(escapeID)).toBeVisible();
      expect(screen.getAllByTestId(closeID)).toHaveLength(1);
      expect(open).toHaveBeenCalledTimes(1);
      expect(measure).toHaveBeenCalled();

      await act(async () => settle());
      expect(screen.getByTestId('ai-feature-source-unavailable')).toBeVisible();
      expect(
        screen.queryByTestId('conversation-local-file-source-detail'),
      ).toBeNull();
      expect(screen.getByTestId(escapeID)).toBeVisible();
      expect(screen.getAllByTestId(closeID)).toHaveLength(1);
      await fireEvent.press(screen.getByTestId(closeID));
      expect(screen.queryByTestId(sheetID)).toBeNull();
      expect(open.mock.calls[0]?.[0].aborted).toBe(true);
      expect(open).toHaveBeenCalledTimes(1);
    } finally {
      measure.mockRestore();
      state.restore();
    }
  },
);
