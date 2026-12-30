import { createRecordRepository } from '@orot/storage';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { getRagConversationFailureCopy } from '../copy';
import { coldSessionFixture } from '../testSupport/coldSessionFixture';

type Fixture = Awaited<ReturnType<typeof coldSessionFixture>>;
const row = healthObservation(
  'synthetic',
  'heart_rate',
  '2026-09-01T01:00:00Z',
);
const records = (f: Fixture) => createRecordRepository(f.connection.database);
const change = (f: Fixture) =>
  records(f).put(
    'health_observation',
    JSON.parse(JSON.stringify(row).replace(/72/g, '95')),
  );
const remove = (f: Fixture) =>
  records(f).delete('health_observation', 'synthetic');
/** Continue already passed its first check when this happens. */
const afterFirstCheck =
  (act: (f: Fixture) => unknown) => async (f: Fixture) => {
    const adopt = f.retention.adoptTurn;
    jest.spyOn(f.retention, 'adoptTurn').mockImplementation(async (...args) => {
      const turn = await adopt(...args);
      await act(f);
      return turn;
    });
  };
const failReads = (f: Fixture) => {
  jest
    .spyOn(f.dependencies, 'loadLocalData')
    .mockRejectedValue(new Error('Synthetic storage read failure.'));
};
const changeSelection = async (f: Fixture) => {
  const selected = await f.dependencies.selectedAi();
  f.dependencies.selectedAi.mockResolvedValue({
    ...selected,
    recipient: 'another account',
  });
};

/** The app restarted, and Continue is on screen before anything happens to the records. */
test.each([
  ['a record changed', change],
  ['a record was deleted', remove],
  ['a record changed after the first check', afterFirstCheck(change)],
  ['a record was deleted after the first check', afterFirstCheck(remove)],
] as const)(
  'after a restart, Continue answers when %s',
  async (_cause, act) => {
    await withWaitingAnswer(async f => {
      await act(f);
      await f.requests.resumeCold(1, 'request');
      expect(f.session().error ?? '').toBe('');
      expect(await f.storage.read('request')).not.toBeNull();
      expect(f.session().busy).toBe(false);
    });
  },
);

test.each([
  ['the records could not be read', failReads],
  ['the selected model changed', changeSelection],
] as const)(
  'after a restart, Continue names the reason when %s',
  async (_cause, act) => {
    await withWaitingAnswer(async f => {
      const searches = f.search.mock.calls.length;
      await act(f);
      await f.requests.resumeCold(1, 'request');
      expect(f.session().error).toBe(
        getRagConversationFailureCopy('unavailable'),
      );
      expect(f.generate).not.toHaveBeenCalled();
      expect(f.search).toHaveBeenCalledTimes(searches);
      expect(f.session().busy).toBe(false);
    });
  },
);

async function withWaitingAnswer(run: (f: Fixture) => Promise<void>) {
  const f = await coldSessionFixture();
  try {
    await records(f).put('health_observation', row);
    expect(
      await f.cold.inspect(
        { requestId: 'request', sessionId: 'session', sessionVersion: 0 },
        new AbortController().signal,
      ),
    ).toBeDefined();
    await run(f);
  } finally {
    jest.restoreAllMocks();
    f.requests.dispose();
    f.connection.close();
  }
}
