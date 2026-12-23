import '../../../test-support/mocks/safeArea';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import * as workflow from '../classificationWorkflow';
import {
  installClassificationModalWitnesses,
  readerModalHost,
  readerModalBody,
  readerDirectClose,
} from '../testSupport/classificationModalWitnesses';
import {
  event,
  renderScreen,
  repository,
  result,
} from '../testSupport/MedicalAppointmentClassificationScreenTestFixtures';

const modal = 'classification-expanded-reader';
const close = 'classification-close-reader';
const open = 'medical-appointment-import';
const stage = 'medical-appointment-confirmation';
const guard = 'classification-reader-protected-band';
const first = '3f2c74dd-d42a-4a21-b5b0-ff86af79149f';
const second = '70afbb95-1dd7-4dac-a104-3d935ba76ea8';
const insets = { top: 47, left: 0, right: 0, bottom: 34 };

const shape = (width: number, height: number) => ({
  x: 0,
  y: 0,
  width,
  height,
});

function measure(
  id: string,
  layout: object,
  scope: Pick<typeof screen, 'getByTestId'> = screen,
) {
  return fireEvent(scope.getByTestId(id), 'layout', {
    nativeEvent: { layout },
  });
}

function measureLine() {
  return fireEvent(
    screen.getByTestId('classification-text-measurement', {
      includeHiddenElements: true,
    }),
    'textLayout',
    {
      nativeEvent: {
        lines: [{ text: 'One synthetic source line', height: 100 }],
      },
    },
  );
}

test('the existing expanded calendar review donates only its measured empty close band', async () => {
  const witnesses = installClassificationModalWitnesses();
  witnesses.hold();
  const events = [event('a', 'Synthetic clinic visit', '2035-06-02')];
  const classify = jest
    .spyOn(workflow, 'classifyCalendarEvents')
    .mockResolvedValue(result(events));
  const entered = await renderScreen([events], repository());
  const visibleReader = () => within(screen.getByTestId(modal));
  const measureGeometry = (nativeEvent: object, bodyHeight?: number) => {
    witnesses.geometry(nativeEvent);
    if (bodyHeight !== undefined) witnesses.bodyHeight(bodyHeight);
    return fireEvent(
      visibleReader().getByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      }),
      'geometryChange',
      { nativeEvent },
    );
  };
  const nativeWindow = (id: string, height = 844) => ({
    windowObservationID: id,
    windowBounds: shape(390, height),
    viewportBounds: shape(390, height),
    safeAreaInsets: insets,
    reservedRegionsSupported: true,
    reservedRegions: [],
    navigationSide: 'bottom',
    hasHinge: false,
  });
  const measureOwner = async (height: number, bodyHeight = height - 44) => {
    witnesses.bodyHeight(bodyHeight);
    await measure(readerModalHost, shape(358, height), visibleReader());
    await measure(readerModalBody, shape(358, bodyHeight), visibleReader());
    await act(async () => witnesses.release());
  };
  const top = () =>
    visibleReader().queryByTestId('floating-modal-action-overlay');
  const dock = () => visibleReader().queryByTestId(readerDirectClose);
  const openReader = async () => {
    await measure(stage, shape(272, 110));
    await measureLine();
    expect(screen.getByTestId(open)).toHaveProp(
      'accessibilityLabel',
      '전체 화면으로 내용 보기',
    );
    await fireEvent.press(screen.getByTestId(open));
  };
  try {
    await openReader();
    const firstDismiss = screen.getByTestId(modal).props.onDismiss;
    await measureGeometry(nativeWindow(first));
    await measure(stage, shape(358, 719));
    await measureLine();
    const actualStage = visibleReader().getByTestId(stage);
    const actualBody = visibleReader().getByTestId(readerModalBody);
    expect(within(actualBody).getByTestId(stage)).toBe(actualStage);
    expect(visibleReader().queryByTestId(guard)).toBeNull();
    expect(top()).toBeNull();
    expect(dock()).toBeVisible();
    expect(within(actualBody).queryByTestId(close)).toBeNull();
    await measureOwner(763);
    expect(top()).toBeVisible();
    expect(dock()).toBeNull();
    expect(visibleReader().getByTestId(stage)).toBe(actualStage);
    expect(visibleReader().queryByTestId(guard)).toBeNull();
    expect(visibleReader().getAllByTestId(close)).toHaveLength(1);
    expect(visibleReader().getByTestId(close)).toBeEnabled();
    expect(visibleReader().getByTestId(open)).toBeEnabled();

    const retiredTop = visibleReader().getByTestId(close).props.onPress;
    // Layout expands downward when the actual top proof retires the direct
    // dock. Until the same child reports that new size, do not oscillate.
    witnesses.bodyHeight(763);
    await measure(readerModalBody, shape(358, 763), visibleReader());
    expect(dock()).toBeNull();
    expect(top()).toBeNull();
    await act(async () => retiredTop());
    expect(visibleReader().getByTestId(stage)).toBe(actualStage);
    await measure(stage, shape(358, 763));
    expect(top()).toBeVisible();
    expect(dock()).toBeNull();
    await measureGeometry(
      {
        ...nativeWindow(first),
        dockedKeyboardFrame: { x: 275, y: 47, width: 110, height: 90 },
      },
      763,
    );
    await measureOwner(763, 763);
    // The former right slot is blocked, but the same body's existing empty
    // band still has room left of the measured obstruction.
    expect(visibleReader().queryByTestId(guard)).toBeNull();
    expect(
      visibleReader().getByTestId('floating-modal-action-overlay'),
    ).toHaveStyle({ start: 207, top: 0, position: 'absolute' });
    await measureGeometry(nativeWindow(first), 763);
    await measureOwner(763, 763);
    expect(visibleReader().queryByTestId(guard)).toBeNull();
    await measureGeometry(nativeWindow(first, 164));
    await measureOwner(83);
    await measure(stage, shape(358, 39));
    expect(visibleReader().queryByTestId(guard)).toBeNull();
    expect(top()).toBeNull();
    expect(dock()).toBeVisible();
    expect(
      within(visibleReader().getByTestId(readerModalBody)).getByTestId(stage),
    ).toBe(actualStage);

    const retiredDock = visibleReader().getByTestId(close).props.onPress;
    await measureGeometry({ windowDetached: first });
    witnesses.hold();
    await measureGeometry(nativeWindow(second));
    await measure(stage, shape(358, 719));
    expect(visibleReader().queryByTestId(guard)).toBeNull();
    expect(top()).toBeNull();
    expect(dock()).toBeVisible();
    await act(async () => retiredDock());
    await measureOwner(763);
    expect(top()).toBeVisible();
    expect(visibleReader().queryByTestId(guard)).toBeNull();
    await fireEvent.press(visibleReader().getByTestId(close));
    await act(async () => firstDismiss());
    expect(classify).not.toHaveBeenCalled();

    await openReader();
    await measureGeometry(nativeWindow(second));
    await measure(stage, shape(358, 719));
    await measureLine();
    await measureOwner(763);
    const dismiss = screen.getByTestId(modal).props.onDismiss;
    await fireEvent.press(visibleReader().getByTestId(open));
    expect(classify).not.toHaveBeenCalled();
    await act(async () => {
      dismiss();
      dismiss();
    });
    expect(classify).toHaveBeenCalledTimes(1);
  } finally {
    await entered.view.unmount();
    classify.mockRestore();
    witnesses.restore();
  }
});
