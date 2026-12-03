import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { SqlDatabase } from '@orot/storage';
import { independentReadMutation } from '../storage/protectedReadEpoch';
import { useTimelineDates } from './useTimelineDates';
import {
  captureTimelineReadOwner,
  type readProtectedTimeline,
} from './timelineReadAccess';
import { isCurrentLocalAgentMemoryDatabase } from '../storage/secureDatabase';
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
