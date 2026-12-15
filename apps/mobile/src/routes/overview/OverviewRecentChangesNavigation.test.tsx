import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { ScrollView } from 'react-native';
import { exerciseDisplayTransitions } from '../../../test-support/displayTransitions';
import { t } from '../../i18n';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';
import * as changeText from './overviewCompactChangeText';
import { overviewMetricStyles } from './overviewMetricStyles';
import * as snapshots from './overviewRecentChangesSnapshot';
import {
  mountRecentChanges,
  registerRecentChangesScene,
  weeklySleep,
} from './testSupport/recentChangesFixture';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
const scene = registerRecentChangesScene();
afterEach(() => jest.restoreAllMocks());

const detail = () => screen.getByTestId('overview-recent-changes-detail');
const sleepCard = () => screen.getByTestId('overview-recent-change-card-sleep');
const scroll = () => screen.getByTestId('navigation-route-scroll');

test('heading and body share a single open and Back retains the dashboard offset', async () => {
  const format = jest.spyOn(changeText, 'overviewCompactChangeText');
  const build = jest.spyOn(snapshots, 'recentChangesSnapshot');
  const read = jest.fn(() => weeklySleep);
  const host = await mountRecentChanges({
    get sleep() {
      return read();
    },
  });
  const tile = screen.getByRole('button', {
    name: t('overview.recentChanges'),
  });
  expect(tile).toHaveProp('testID', 'overview-recent-changes-section');
  expect(tile).toHaveProp('accessibilityHint', '최근 달라진 점을 자세히 봐요.');
  const rootScroll = scroll();
  const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
  await fireEvent.scroll(rootScroll, {
    nativeEvent: { contentOffset: { x: 0, y: 184 } },
  });
  const pending = Promise.withResolvers<boolean>();
  host.confirmAvailable.mockReturnValueOnce(pending.promise);
  expect(format).toHaveBeenCalled();
  const published = build.mock.results.at(-1)?.value;
  build.mockClear();
  format.mockClear();
  read.mockClear();
  await fireEvent.press(
    within(tile).getByTestId('overview-recent-changes-heading'),
  );
  await fireEvent.press(
    within(tile).getByTestId('overview-recent-change-sleep'),
  );
  await act(async () => pending.resolve(true));
  expect(host.confirmAvailable).toHaveBeenCalledTimes(1);
  expect(host.controller.getSnapshot().routes).toHaveLength(2);
  const route = host.controller.getSnapshot().currentRoute;
  expect(route.name).toBe('overview-recent-changes');
  expect(host.owner.get(route)?.kind).toBe('ready');
  expect(host.owner.get(route)).toBe(published);
  expect(
    within(detail()).getAllByTestId(/^overview-recent-change-card-/),
  ).toHaveLength(1);
  expect(sleepCard()).toHaveTextContent(
    /^수면최근 7일, 하루 평균 수면 시간이 30분 늘었어요\.$/u,
  );
  expect(detail()).not.toHaveTextContent(/\d{4}-\d{2}-\d{2}/u);
  expect(within(detail()).queryByLabelText(/\d{4}-\d{2}-\d{2}/u)).toBeNull();
  expect(read).not.toHaveBeenCalled();
  expect(format).not.toHaveBeenCalled();
  expect(build).not.toHaveBeenCalled();
  await fireEvent.scroll(scroll(), {
    nativeEvent: { contentOffset: { x: 0, y: 36 } },
  });
  await host.back();
  expect(host.controller.getSnapshot().currentRoute).toBe(host.origin);
  expect(host.owner.get(route)).toBeUndefined();
  expect(screen.getByTestId('overview-recent-changes-section')).toBeVisible();
  expect(scroll()).toBe(rootScroll);
  expect(scrollTo).not.toHaveBeenCalled();
  // Sample the scroll owner's stored value after Back, independently of the detail.
  const replay = host.captureRootOffset();
  replay!(() => true);
  await waitFor(() =>
    expect(scrollTo).toHaveBeenCalledWith({
      x: 0,
      y: 184,
      animated: false,
    }),
  );
  await host.view.unmount();
});

test.each(['empty', 'unavailable'] as const)(
  '%s uses one ordinary card with its existing message',
  async kind => {
    const comparison = {
      ...weeklySleep.comparison!,
      recent: weeklySleep.comparison!.previous,
    };
    const host = await mountRecentChanges(
      { sleep: { ...weeklySleep, comparison } },
      ['sleep'],
      kind === 'empty',
    );
    await host.open();
    const card = within(detail()).getByTestId(/^overview-recent-change-card-/);
    expect(card).toHaveStyle(overviewMetricStyles.metricWidgetShell);
    expect(
      within(card).getByText(
        t(
          kind === 'empty'
            ? 'overview.recentChangesEmpty'
            : 'overview.recentChangesUnavailable',
        ),
      ),
    ).toBeVisible();
    expect(detail()).not.toHaveTextContent(/\d{4}-\d{2}-\d{2}/u);
    await host.back();
    await host.view.unmount();
  },
);

test('switcher, background and lock keep the published card through return', async () => {
  const host = await mountRecentChanges();
  await host.open();
  const card = sleepCard();
  const viewed = detail();
  const scroller = scroll();
  await exerciseDisplayTransitions(scene, () => {
    expect(detail()).toBe(viewed);
    expect(scroll()).toBe(scroller);
    expect(sleepCard()).toBe(card);
    expect(card).toBeVisible();
    expect(card).toHaveTextContent(/30분 늘었어요/u);
    expect(
      within(detail()).queryByTestId('overview-recent-change-card-status'),
    ).toBeNull();
    expect(host.confirmAvailable).toHaveBeenCalledTimes(1);
  });
  await host.back();
  expect(host.controller.getSnapshot().currentRoute).toBe(host.origin);
  await host.view.unmount();
});

test.each([notifyLocalDataCleared, notifyLocalSourceDeleted])(
  'a committed deletion retires the card (%#)',
  async remove => {
    const host = await mountRecentChanges();
    await host.open();
    expect(sleepCard()).toBeVisible();
    await act(async () => scene.move('background'));
    await act(async () => remove());
    expect(detail()).not.toHaveTextContent(/30분/);
    expect(within(detail()).queryByLabelText(/30분/)).toBeNull();
    expect(
      screen.getByText(t('overview.recentChangesUnavailable')),
    ).toBeVisible();
    await act(async () => scene.move('active'));
    expect(detail()).not.toHaveTextContent(/30분/);
    await host.back();
    await host.view.unmount();
  },
);

test.each(['inactive', 'background', 'lock'] as const)(
  'a pending open is cancelled on %s even if permission resolves later',
  async step => {
    const host = await mountRecentChanges();
    const pending = Promise.withResolvers<boolean>();
    host.confirmAvailable.mockReturnValueOnce(pending.promise);
    await host.open();
    expect(host.confirmAvailable).toHaveBeenCalledTimes(1);
    await act(async () => (step === 'lock' ? scene.lock() : scene.move(step)));
    await act(async () =>
      step === 'lock' ? scene.unlock() : scene.move('active'),
    );
    expect(host.controller.getSnapshot().currentRoute).toBe(host.origin);
    // A stalled native request cannot block a new tap or unpublish its card.
    const next = Promise.withResolvers<boolean>();
    host.confirmAvailable.mockReturnValueOnce(next.promise);
    await host.open();
    expect(host.confirmAvailable).toHaveBeenCalledTimes(2);
    await act(async () => pending.resolve(true));
    expect(host.controller.getSnapshot().currentRoute).toBe(host.origin);
    // Finishing the first request must not release the new tap's guard.
    await host.open();
    expect(host.confirmAvailable).toHaveBeenCalledTimes(2);
    await act(async () => next.resolve(true));
    expect(host.controller.getSnapshot().routes).toHaveLength(2);
    expect(sleepCard()).toBeVisible();
    await host.back();
    expect(host.controller.getSnapshot().currentRoute).toBe(host.origin);
    await host.view.unmount();
  },
);

test('a background owner cannot open a new detail', async () => {
  const host = await mountRecentChanges();
  await act(async () => scene.move('background'));
  await host.open();
  expect(host.controller.getSnapshot().currentRoute).toBe(host.origin);
  expect(host.confirmAvailable).not.toHaveBeenCalled();
  await host.view.unmount();
});

test('pressing the sentence still checks availability before publishing a new card', async () => {
  const host = await mountRecentChanges();
  host.confirmAvailable.mockResolvedValueOnce(false);
  const sentence = screen.getByTestId('overview-recent-change-sleep');
  await fireEvent.press(sentence);
  expect(host.confirmAvailable).toHaveBeenCalledTimes(1);
  expect(host.controller.getSnapshot().currentRoute).toBe(host.origin);
  await fireEvent.press(sentence);
  expect(sleepCard()).toBeVisible();
  await host.view.unmount();
});
