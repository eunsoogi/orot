import '../../layout/testSupport/ordinaryTextSize';
import '../../../test-support/mocks/safeArea';
import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import * as workflow from '../classificationWorkflow';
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
const paddedStage = 'classification-reader-stage';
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
  const events = [event('a', 'Synthetic clinic visit', '2035-06-02')];
  const classify = jest
    .spyOn(workflow, 'classifyCalendarEvents')
    .mockResolvedValue(result(events));
  const entered = await renderScreen([events], repository());
  const visibleReader = () => within(screen.getByTestId(modal));
  const clearance = () =>
    StyleSheet.flatten(visibleReader().getByTestId(paddedStage).props.style)
      .paddingTop;
  const measureGeometry = (nativeEvent: object) =>
    fireEvent(
      visibleReader().getByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      }),
      'geometryChange',
      { nativeEvent },
    );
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
  const measureOwner = (height: number) =>
    measure(
      'classification-reader-action-owner',
      { x: 16, y: 47, width: 358, height },
      visibleReader(),
    );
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
    await measure(stage, shape(358, 688));
    await measureLine();
    expect(clearance()).toBe(75);
    await measureOwner(763);
    expect(clearance()).toBeUndefined();
    expect(visibleReader().getAllByTestId(close)).toHaveLength(1);
    expect(visibleReader().getByTestId(close)).toBeEnabled();
    expect(visibleReader().getByTestId(open)).toBeEnabled();

    await measure(stage, shape(358, 763));
    await measureGeometry({
      ...nativeWindow(first),
      dockedKeyboardFrame: { x: 275, y: 47, width: 110, height: 90 },
    });
    expect(clearance()).toBe(75);
    await measureGeometry(nativeWindow(first));
    expect(clearance()).toBeUndefined();
    await measureGeometry(nativeWindow(first, 164));
    await measureOwner(83);
    await measure(stage, shape(358, 39));
    expect(clearance()).toBe(75);

    await measureGeometry({ windowDetached: first });
    await measureGeometry(nativeWindow(second));
    await measure(stage, shape(358, 688));
    expect(clearance()).toBe(75);
    await measureOwner(763);
    expect(clearance()).toBeUndefined();
    await fireEvent.press(visibleReader().getByTestId(close));
    await act(async () => firstDismiss());
    expect(classify).not.toHaveBeenCalled();

    await openReader();
    await measureGeometry(nativeWindow(second));
    await measure(stage, shape(358, 688));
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
  }
});
