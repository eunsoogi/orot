import '../../../test-support/mocks/safeArea';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import type { ReactElement } from 'react';
import { ScheduleEventSheet } from '../../calendar/ScheduleEventSheet';
import { PersonalSourceSheet } from '../../aiFeatures/integration/PersonalSourceSheet';
import {
  modalWindowSensorID,
  tallModalPresenter,
} from '../testSupport/firstShortModalGeometryFixture';
import { mockMeasuredModalBody } from '../testSupport/measuredModalBodyFixture';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import { ArchivedPairedDetailModal } from '../../ragConversation/ArchivedPairedDetailModal';
import { ConversationA2UIModalView } from '../../ragConversation/ConversationA2UIModalView';
import { OverviewDailyReportDetail } from '../../routes/overview/OverviewDailyReportDetail';
import { ClassificationReaderFrame } from '../../medicalAppointments/ClassificationReaderFrame';
const geometry = tallModalPresenter('right');
const message = 'Synthetic modal body';
const report = {
  title: 'Synthetic Report',
  sections: [{ title: 'Synthetic evidence', content: message }],
};
const body = {
  id: 'synthetic',
  component: 'Text',
  variant: 'body',
  text: message,
} as const;
const cases: Array<{
  name: string;
  surface: string;
  draw: (close: () => void) => ReactElement;
  marker?: () => ReturnType<typeof screen.getByText>;
  once?: boolean;
}> = [
  {
    name: 'Archived paired',
    surface: 'saved-paired-details-close-surface',
    draw: (close: () => void) => (
      <ArchivedPairedDetailModal close={close} body={body} />
    ),
  },
  {
    name: 'A2UI modal',
    surface: 'conversation-a2ui-close-modal-surface',
    draw: (close: () => void) => (
      <ConversationA2UIModalView close={close} panel={<Text>{message}</Text>} />
    ),
  },
  {
    name: 'Daily detail',
    surface: 'daily-report-detail-close-surface',
    draw: (close: () => void) => (
      <OverviewDailyReportDetail
        report={report}
        onClose={close}
        onDismiss={jest.fn()}
      />
    ),
  },
  {
    name: 'Classification reader',
    surface: 'classification-close-reader-surface',
    draw: (close: () => void) => (
      <ClassificationReaderFrame
        expanded
        closing={false}
        close={close}
        dismissed={jest.fn()}
      >
        <Text>{message}</Text>
      </ClassificationReaderFrame>
    ),
  },
  {
    name: 'Schedule preview',
    surface: 'schedule-event-sheet-close-surface',
    draw: close => (
      <ScheduleEventSheet
        date="2035-06-04"
        items={[]}
        isSelected={() => false}
        draftActive={false}
        selectionDisabled={false}
        close={close}
        open={jest.fn()}
        select={jest.fn()}
      />
    ),
    marker: () => screen.getByRole('header'),
  },
  {
    name: 'Personal source',
    surface: 'conversation-personal-source-close-surface',
    once: true,
    draw: close => (
      <PersonalSourceSheet close={close}>
        <Text>{message}</Text>
      </PersonalSourceSheet>
    ),
  },
];
function escape(marker: () => ReturnType<typeof screen.getByText>) {
  let owner = marker();
  while (!owner.props.onAccessibilityEscape && owner.parent)
    owner = owner.parent;
  expect(typeof owner.props.onAccessibilityEscape).toBe('function');
  return owner.props.onAccessibilityEscape as () => void;
}

test.each(cases)(
  '$name has no stale AX authority after the explicit current window detach',
  async ({ surface, draw, marker = () => screen.getByText(message), once }) => {
    const measurement = mockMeasuredModalBody();
    try {
      const close = jest.fn();
      const tree = (visible: boolean) => (
        <NavigationGeometryProvider>
          {visible ? draw(close) : null}
        </NavigationGeometryProvider>
      );
      const ui = await render(tree(false));
      const parent = screen.getByTestId(modalWindowSensorID, {
        includeHiddenElements: true,
      });
      await fireEvent(parent, 'geometryChange', { nativeEvent: geometry });
      await ui.rerender(tree(true));
      const sensor = screen
        .getAllByTestId(modalWindowSensorID, { includeHiddenElements: true })
        .find(node => node !== parent);
      if (!sensor) throw Error('Missing actual modal sensor');
      await fireEvent(sensor, 'geometryChange', { nativeEvent: geometry });
      const native = screen.getByTestId(surface);
      expect(native).toHaveProp('layoutMode', 'right');
      const oldOwner = native.props.railActionOwner;
      expect(oldOwner).toEqual(expect.any(String));
      const oldNative = native.props.onAction;
      const id = native.props.actions[0].id;
      const packet = { nativeEvent: { id, railActionOwner: oldOwner } };
      const oldAX = escape(marker);
      const sameContent = marker();
      if (!once) await act(() => oldAX());
      const admitted = once ? 0 : 1;
      expect(close).toHaveBeenCalledTimes(admitted);
      let afterNative = -1,
        afterAX = -1;
      await act(() => {
        sensor.props.onGeometryChange({
          nativeEvent: { windowDetached: geometry.windowObservationID },
        });
        oldNative(packet);
        afterNative = close.mock.calls.length;
        oldAX();
        afterAX = close.mock.calls.length;
      });
      expect(afterNative).toBe(admitted);
      expect(marker()).toBe(sameContent);
      expect(screen.queryByTestId(surface)).toBeNull();
      await fireEvent(sensor, 'geometryChange', { nativeEvent: geometry });
      expect(screen.getByTestId(surface).props.railActionOwner).not.toEqual(
        oldOwner,
      );
      await act(() => oldNative(packet));
      expect(close).toHaveBeenCalledTimes(afterAX);
      await act(() => escape(marker)());
      expect(close).toHaveBeenCalledTimes(afterAX + 1);
      expect(afterAX).toBe(admitted);
    } finally {
      measurement.restore();
    }
  },
);
