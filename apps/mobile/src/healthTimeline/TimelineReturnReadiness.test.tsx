import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react-native';
import type { SqlDatabase } from '@orot/storage';
import { independentReadMutation } from '../storage/protectedReadEpoch';
import { useTimelineDates } from './useTimelineDates';
import {
  captureTimelineReadOwner,
  type readProtectedTimeline,
} from './timelineReadAccess';
import { isCurrentLocalAgentMemoryDatabase } from '../storage/secureDatabase';
import { TimelineResults } from './TimelineResults';
import { t } from '../i18n';
import { useTimelineResults } from './useTimelineResults';

jest.mock('../storage/protectedReadEpoch', () => ({
  independentReadMutation: jest.fn(),
}));
jest.mock('../storage/secureDatabase', () => ({
  isCurrentLocalAgentMemoryDatabase: jest.fn(() => true),
}));

test.each([
  'same owner',
  'replaced before completion',
  'replaced before application',
])('native date sheet return: %s', async scenario => {
  const dates = { start: '2035-06-01', end: '2035-06-30' };
  const onChange = jest.fn();
  let database = {} as SqlDatabase;
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(candidate => candidate === database);
  const captureOwner = () => captureTimelineReadOwner(database);
  const view = await renderHook(
    ({ ready }: { ready: boolean }) =>
      useTimelineDates(dates, ready, onChange, captureOwner),
    {
      initialProps: { ready: true },
    },
  );
  await act(() => view.result.current.open('start'));
  await view.rerender({ ready: false });
  if (scenario === 'replaced before completion') database = {} as SqlDatabase;
  await act(() => view.result.current.complete({ date: '2035-06-12' }));
  if (scenario === 'replaced before application') database = {} as SqlDatabase;
  expect(onChange).not.toHaveBeenCalled();
  await view.rerender({ ready: true });
  if (scenario !== 'same owner') {
    expect(onChange).not.toHaveBeenCalled();
    await act(() => view.result.current.open('end'));
    await act(() => view.result.current.complete({ date: '2035-06-28' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ ...dates, end: '2035-06-28' });
    return;
  }
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith({
    ...dates,
    start: '2035-06-12',
  });
});

test('an unchanged database with a new write revision rebuilds before accepting another read', async () => {
  jest.mocked(isCurrentLocalAgentMemoryDatabase).mockReturnValue(true);
  const range = {
    from: '2035-06-01T00:00:00.000Z',
    to: '2035-07-01T00:00:00.000Z',
  };
  const owner = {
    execute: async () => ({ rows: [] }),
  } as unknown as SqlDatabase;
  let revision = 1;
  jest.mocked(independentReadMutation).mockImplementation(() => revision);
  const readRevisions: number[] = [];
  const read: typeof readProtectedTimeline = (operation, session) => {
    if (session?.owner && session.mutation !== revision)
      throw new Error('Retired cursor would have reached storage');
    if (session) {
      session.owner = owner;
      session.mutation = revision;
    }
    readRevisions.push(revision);
    return operation(owner);
  };
  const onDetailState = jest.fn();
  const view = await renderHook(
    ({ ready }: { ready: boolean }) =>
      useTimelineResults(
        'allowed',
        ready,
        read,
        range,
        'symptom_entry',
        false,
        onDetailState,
      ),
    { initialProps: { ready: true } },
  );
  await waitFor(() => expect(view.result.current.page.status).toBe('ready'));
  await view.rerender({ ready: false });
  revision++;
  expect(readRevisions).toEqual([1]);
  await view.rerender({ ready: true });
  await waitFor(() => expect(readRevisions).toEqual([1, 2]));
  expect(view.result.current.page.status).toBe('ready');
});

test('reversed dates retain the timeline and can be corrected from the same screen', async () => {
  const dates = { start: '2035-06-01', end: '2035-06-30' };
  const onDatesChange = jest.fn();
  const owner = {
    execute: async () => ({ rows: [] }),
  } as unknown as SqlDatabase;
  jest.mocked(isCurrentLocalAgentMemoryDatabase).mockReturnValue(true);
  const read: typeof readProtectedTimeline = (operation, session) => {
    if (session) session.owner = owner;
    return operation(owner);
  };
  await render(
    <TimelineResults
      active
      access="allowed"
      ready
      calendarStatus="restricted"
      detailNotice={false}
      onDetailState={jest.fn()}
      onProtectionCover={jest.fn()}
      dates={dates}
      kind={null}
      onDatesChange={onDatesChange}
      onFilterChange={jest.fn()}
      range={{
        from: '2035-06-01T00:00:00.000Z',
        to: '2035-07-01T00:00:00.000Z',
      }}
      read={read}
    />,
  );
  const end = () =>
    screen.getByRole('button', {
      name: t('healthTimeline.end', { day: dates.end }),
    });
  const list = screen.getByTestId('health-timeline-list');
  const result = (date: string) =>
    fireEvent(
      screen.getByTestId('manual-history-date-sheet-anchor', {
        includeHiddenElements: true,
      }),
      'result',
      { nativeEvent: { date } },
    );
  await waitFor(() => expect(end()).toBeEnabled());
  await fireEvent.press(end());
  await result('2035-05-31');
  expect(screen.getByText(t('healthTimeline.invalidRange'))).toBeVisible();
  expect(screen.getByTestId('health-timeline-list')).toBe(list);
  expect(onDatesChange).not.toHaveBeenCalled();
  expect(end()).toBeEnabled();
  await fireEvent.press(end());
  await result('2035-06-28');
  expect(onDatesChange).toHaveBeenCalledTimes(1);
  expect(onDatesChange).toHaveBeenCalledWith({ ...dates, end: '2035-06-28' });
  expect(screen.queryByText(t('healthTimeline.invalidRange'))).toBeNull();
});
