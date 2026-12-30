import '../../../test-support/mocks/safeArea';
import { pairRows } from '../../../test-support/pairRows';
import { act } from '@testing-library/react-native';
import { overlaps } from '../../layout/testSupport/measuredLayout';
import {
  mountTopActionShell,
  topActionWindows,
  type TopActionScale,
  type TopActionWindow,
} from '../../navigation/testSupport/topActionShell';
import { ScheduleRoute } from '../../routes/ScheduleRoute';
import { fixture } from '../testSupport/scheduleTimelineWindowTestFixture';

afterEach(() => {
  jest.restoreAllMocks();
});

const lines: Record<TopActionWindow, Record<TopActionScale, number>> = {
  'iPhone 390': { 1: 82, 0.823: 75, 3.571: 122 },
  'iPhone 320': { 1: 82, 0.823: 75, 3.571: 122 },
  'Duo in portrait': { 1: 105, 0.823: 98, 3.571: 145 },
};

/** The owner keeps the pinned glass header of the Schedule (2026-12-24). That is an
 * exception for the header only: its buttons are where every screen has them. */
test.each(
  pairRows<TopActionWindow, TopActionScale>(
    Object.keys(topActionWindows) as TopActionWindow[],
    [1, 0.823, 3.571],
  ),
)(
  'the Schedule on %s, text %s, keeps its pinned header and has its buttons on the shared line',
  async (on, fontScale) => {
    const calendar = fixture();
    await act(calendar.owner.start);
    const { layout, safe, view, width } = await mountTopActionShell({
      on,
      fontScale,
      settings: false,
      titleID: 'calendar-title',
      ownScroll: true,
      children: (
        <ScheduleRoute
          bridge={calendar.range}
          appointmentRepository={calendar.repo}
          appointmentState="ready"
          calendarSync={calendar.owner.getSnapshot()}
          onRetry={jest.fn()}
          onOpenAppointments={jest.fn()}
          onOpenMedicalAppointments={jest.fn()}
          onAppointmentsChanged={jest.fn()}
        />
      ),
    });
    const nodes = layout();
    const buttons = nodes.filter(
      ({ parents }) => parents.at(-1)?.testID === 'navigation-floating-actions',
    );
    expect(
      buttons.map(({ testID, x, y, width: w, height }) => [
        testID,
        [x, y, w, height],
      ]),
    ).toEqual([
      [
        'schedule-open-appointments',
        [width - 116, lines[on][fontScale], 44, 44],
      ],
      ['open-medical-appointments', [width - 64, lines[on][fontScale], 44, 44]],
    ]);
    const header = nodes.find(
      ({ testID }) => testID === 'schedule-pinned-header',
    )!;
    expect(header.parents.some(({ scrolls }) => scrolls)).toBe(false);
    const inHeader = nodes.filter(
      ({ parents, text }) => text && parents.includes(header),
    );
    const ids = inHeader.map(({ testID }) => testID);
    expect(ids).toEqual(
      expect.arrayContaining(['calendar-title', 'calendar-month-title']),
    );
    for (const { drawn, text } of inHeader)
      for (const button of buttons)
        expect([text, overlaps(drawn!, button)]).toEqual([text, false]);
    // The buttons add no strip of their own above the header.
    const region = nodes.find(
      ({ testID }) => testID === 'navigation-content-region',
    )!;
    expect(region.y).toBe(safe.top);
    await view.unmount();
    calendar.owner.stop();
  },
);
