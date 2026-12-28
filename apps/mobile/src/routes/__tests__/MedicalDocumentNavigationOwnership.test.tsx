import '../../../test-support/mocks/bottomSafeArea';
import '../../../test-support/mocks/hiddenSymbols';
import { mockMeasureInWindow } from '../../../test-support/measureInWindow';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { ActionSheetIOS, Dimensions } from 'react-native';
import { pressPageAction } from '../../aiFeatures/integration/testSupport/pressPageAction';
import { t } from '../../i18n';
import { reportShortRailMount } from '../../navigation/testSupport/reportShortRailMount';
import type { NavigationGeometryPayload } from '../../navigation/navigationGeometry';
import {
  attached,
  ordinary,
} from '../../navigation/testSupport/physicalRailHarness';
import {
  createMedicalDocumentImportTestService,
  renderMedicalDocumentRecords,
  stagedMedicalDocument,
} from '../testSupport/renderMedicalDocumentRecords';

const originalWindow = Dimensions.get('window');
const originalScreen = Dimensions.get('screen');
const mainRailID = 'navigation-right-rail';
const pageRailID = 'navigation-page-action-surface';
const overflowID = 'navigation-page-action-overflow';
const saveAction = 'page:save-medical-document';
const cancelAction = 'page:cancel-medical-document';
const bodyID = 'medical-document-review-details';
const saveID = 'medical-document-save';
const cancelID = 'medical-document-cancel';
const topID = 'navigation-top-chrome';
const saveLabel = t('medicalDocument.review.save');
const cancelLabel = t('medicalDocument.review.cancel');

beforeEach(() => {
  mockMeasureInWindow();
});

afterEach(() => {
  Dimensions.set({ window: originalWindow, screen: originalScreen });
  jest.restoreAllMocks();
});

function sidebar(
  side: 'left' | 'right',
  height: number,
): NavigationGeometryPayload {
  const payload = attached(side, {
    ...ordinary,
    windowBounds: { x: 0, y: 0, width: 600, height },
    safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0, [side]: 22 },
  });
  return {
    ...payload,
    navigationFrame: { ...payload.navigationFrame, y: 20, height: height - 40 },
  };
}

function report(nativeEvent: NavigationGeometryPayload) {
  return fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    }),
    'geometryChange',
    { nativeEvent },
  );
}

async function stage() {
  await fireEvent.press(screen.getByTestId('records-import-medical-document'));
  const body = await screen.findByTestId(bodyID);
  expect(within(body).queryByTestId(saveID)).toBeNull();
  expect(within(body).queryByTestId(cancelID)).toBeNull();
}

function expectOneDecision() {
  for (const id of [saveID, cancelID])
    expect(
      screen.getAllByTestId(id, { includeHiddenElements: true }),
    ).toHaveLength(1);
}

async function pressShortRail(id: string, order: number) {
  const rail = screen.getByTestId(mainRailID);
  expect(rail.props.scrollRailPlan.pages.flat()).toContain(id);
  if (!rail.props.shortRailMountRequest.granted)
    await reportShortRailMount(rail, true, order);
  const admitted = screen.getByTestId(mainRailID);
  expect(admitted.props.shortRailMountRequest.granted).toBe(true);
  await fireEvent(admitted, 'action', {
    nativeEvent: { id, railActionOwner: admitted.props.railActionOwner },
  });
}

test.each([
  ['left', 330, 2],
  ['right', 330, 2],
  ['left', 265, 1],
  ['right', 265, 1],
  ['left', 200, 0],
  ['right', 200, 0],
] as const)(
  'keeps one staged review decision with the measured %s rail (%ip, capacity %i)',
  async (side, height, capacity) => {
    const imports = createMedicalDocumentImportTestService({
      discardDocument: jest
        .fn()
        .mockRejectedValueOnce(new Error('Synthetic cleanup failure')),
    });
    const frame = sidebar(side, height);
    await renderMedicalDocumentRecords(imports, 1, frame.windowBounds);
    await report(frame);
    await stage();

    expect(screen.getByTestId(mainRailID)).toHaveProp('layoutMode', side);
    expect(screen.queryByTestId(topID)).toBeNull();
    expect(screen.queryByTestId('feature-model-commit')).toBeNull();
    expect(screen.queryByTestId(overflowID)).toBeNull();
    const menu = jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions');
    if (capacity === 2) {
      expectOneDecision();
      const dock = screen.getByTestId(pageRailID);
      expect(dock).toHaveProp('layoutMode', side);
      expect(within(dock).getByTestId(saveID)).toBeVisible();
      expect(within(dock).getByTestId(cancelID)).toBeVisible();
      await pressPageAction(null, cancelLabel);
    } else {
      const surface = screen.getByTestId(mainRailID);
      expect(surface).toHaveProp('layoutMode', side);
      expect(surface.props.scrollRailPlan.clip.height).toBeGreaterThanOrEqual(
        44,
      );
      const registered = surface.props.scrollRailPlan.pages.flat();
      expect(registered.filter((id: string) => id === saveAction)).toHaveLength(
        1,
      );
      expect(
        registered.filter((id: string) => id === cancelAction),
      ).toHaveLength(1);
      await pressShortRail(cancelAction, 1);
    }
    expect(imports.discardDocument).toHaveBeenCalledWith(stagedMedicalDocument);
    expect(imports.saveDocument).not.toHaveBeenCalled();
    expect(screen.getByTestId('medical-document-review-text-23')).toBeVisible();
    if (capacity === 2) await pressPageAction(null, saveLabel);
    else await pressShortRail(saveAction, 2);
    expect(menu).not.toHaveBeenCalled();
    expect(imports.saveDocument).toHaveBeenCalledWith(stagedMedicalDocument);
    expect(imports.saveDocument).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId(bodyID)).toBeNull();
  },
);

test.each([false, true])(
  'only uses measured top actions without a physical sidebar (Duo: %s)',
  async hasHinge => {
    const imports = createMedicalDocumentImportTestService();
    const frame = {
      ...ordinary,
      hasHinge,
      ...(hasHinge && {
        systemTopBarFrame: {
          x: 0,
          y: 0,
          width: ordinary.windowBounds.width,
          height: 50,
        },
      }),
    };
    await renderMedicalDocumentRecords(imports, 1, frame.windowBounds);
    await report(frame);
    await stage();
    const top = within(screen.getByTestId(topID));
    expect(top.getByRole('button', { name: saveLabel })).toHaveStyle({
      width: 44,
      height: 44,
    });
    expect(top.getByRole('button', { name: cancelLabel })).toBeEnabled();
    expect(screen.queryByTestId(mainRailID)).toBeNull();
    expect(screen.queryByTestId('navigation-back')).toBeNull();
    await fireEvent.press(top.getByTestId(cancelID));
    expect(imports.discardDocument).toHaveBeenCalledTimes(1);
    expect(imports.saveDocument).not.toHaveBeenCalled();
    expect(screen.queryByTestId(bodyID)).toBeNull();
  },
);

test('an old direct rail receipt cannot save or discard a retired stage', async () => {
  const imports = createMedicalDocumentImportTestService();
  const frame = sidebar('right', 265);
  await renderMedicalDocumentRecords(imports, 1, frame.windowBounds);
  await report(frame);
  await stage();
  await reportShortRailMount(screen.getByTestId(mainRailID), true, 1);
  const { railActionOwner, onAction } = screen.getByTestId(mainRailID).props;
  await act(async () => {
    await pressShortRail(cancelAction, 1);
    onAction({ nativeEvent: { id: saveAction, railActionOwner } });
    expect(imports.saveDocument).not.toHaveBeenCalled();
  });
  expect(imports.discardDocument).toHaveBeenCalledWith(stagedMedicalDocument);
  expect(screen.queryByTestId(bodyID)).toBeNull();
  await stage();
  await reportShortRailMount(screen.getByTestId(mainRailID), true, 2);
  await act(async () =>
    onAction({ nativeEvent: { id: saveAction, railActionOwner } }),
  );
  expect(imports.saveDocument).not.toHaveBeenCalled();
  expect(screen.getByTestId(bodyID)).toBeVisible();
  await pressShortRail(saveAction, 3);
  expect(imports.saveDocument).toHaveBeenCalledTimes(1);
});

test('the narrowest phone keeps one direct Cancel and Save on the top line, never in the page', async () => {
  const imports = createMedicalDocumentImportTestService();
  await renderMedicalDocumentRecords(imports, 2, ordinary.windowBounds);
  await report(ordinary);
  await stage();
  const viewportBounds = { ...ordinary.windowBounds, width: 320 };
  await report({ ...ordinary, viewportBounds });
  expect(screen.queryByTestId(mainRailID)).toBeNull();
  expect(screen.queryByTestId('feature-model-commit')).toBeNull();
  expect(screen.queryByTestId(overflowID)).toBeNull();
  const top = within(screen.getByTestId(topID));
  expect(top.getByTestId(saveID)).toBeEnabled();
  expect(top.getByTestId(cancelID)).toBeEnabled();
  expect(screen.getAllByTestId(saveID)).toHaveLength(1);
  expect(screen.getAllByTestId(cancelID)).toHaveLength(1);
  expect(screen.getByTestId('medical-document-review-text-23')).toBeVisible();
  await fireEvent.press(top.getByTestId(saveID));
  expect(imports.saveDocument).toHaveBeenCalledTimes(1);
  expect(imports.saveDocument).toHaveBeenCalledWith(stagedMedicalDocument);
  expect(imports.discardDocument).not.toHaveBeenCalled();
});
