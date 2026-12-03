import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { createLiveHealthProofLease } from '../../healthEvidence/healthContext/liveHealthProofLease';
import { stageLiveResponsesResults } from '../stageLiveResponsesResult';

test.each([
  'unchanged',
  'edit first',
  'revoke first',
  'retire owner',
  'abort',
] as const)(
  'a real guarded SQLite epoch holds the whole result set during %s',
  async mode => {
    const f = openSqliteTestDatabase(':memory:');
    try {
      const db = guardedNativeDatabase(f.database);
      await db.execute(
        'CREATE TABLE synthetic_measurements (id TEXT PRIMARY KEY, value INTEGER)',
      );
      await db.execute(
        "INSERT INTO synthetic_measurements VALUES ('first', 61), ('second', 77)",
      );
      let ownerCurrent = true;
      let firstAllowed = true;
      const borrow = createLiveHealthProofLease(
        db,
        owner => owner === db && ownerCurrent,
      );
      const proof = borrow()!;
      expect(proof.current()).toBe(true);
      const controller = new AbortController();
      let arrived!: () => void;
      let release!: () => void;
      const waiting = new Promise<void>(resolve => {
        arrived = resolve;
      });
      const held = new Promise<void>(resolve => {
        release = resolve;
      });
      const read = async (id: string, approved: number) => {
        const observed = await db.execute(
          'SELECT value FROM synthetic_measurements WHERE id = ?',
          [id],
        );
        return observed.rows[0]?.value === approved;
      };
      const first = jest.fn(() => read('first', 61));
      const second = jest.fn(async () => {
        arrived();
        await held;
        return read('second', 77);
      });
      const handoff = jest.fn(
        async (_results: readonly unknown[], current: () => boolean) => {
          expect(current()).toBe(true);
          expect(proof.current()).toBe(true);
        },
      );
      const staged = stageLiveResponsesResults({
        signal: controller.signal,
        proof,
        scope: {
          functionIds: ['first', 'second'],
          current: () => ownerCurrent,
        },
        results: [
          {
            id: 'first',
            output: '61',
            current: () => firstAllowed,
            reproveSource: first,
          },
          {
            id: 'second',
            output: '77',
            current: () => true,
            reproveSource: second,
          },
        ],
      });
      const admitting = staged.admit(handoff);
      await waiting;
      expect(first).toHaveBeenCalledTimes(1);
      expect(second).toHaveBeenCalledTimes(1);
      expect(handoff).not.toHaveBeenCalled();
      await staged.admit(handoff);
      if (mode === 'edit first')
        await db.execute(
          "UPDATE synthetic_measurements SET value = 82 WHERE id = 'first'",
        );
      if (mode === 'revoke first') firstAllowed = false;
      if (mode === 'retire owner') ownerCurrent = false;
      if (mode === 'abort') controller.abort();
      release();
      await admitting;
      await staged.admit(handoff);
      expect(proof.current()).toBe(false);
      if (mode === 'unchanged') {
        expect(handoff.mock.calls).toEqual([
          [
            [
              { id: 'first', output: '61' },
              { id: 'second', output: '77' },
            ],
            expect.any(Function),
          ],
        ]);
      } else expect(handoff).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  },
);

test('a duplicate result ID does not reprove or expose either approval', async () => {
  const reproveSource = jest.fn(async () => true);
  const proof = { current: () => true, dispose: jest.fn() };
  const result = {
    id: 'duplicate',
    output: 'synthetic',
    current: () => true,
    reproveSource,
  };
  const staged = stageLiveResponsesResults({
    signal: new AbortController().signal,
    proof,
    scope: { functionIds: ['duplicate', 'duplicate'], current: () => true },
    results: [result, { ...result, output: 'different' }],
  });
  const handoff = jest.fn(async () => {});
  await staged.admit(handoff);
  expect(reproveSource).not.toHaveBeenCalled();
  expect(handoff).not.toHaveBeenCalled();
  expect(proof.dispose).toHaveBeenCalledTimes(1);
});

test('aborted staging retires its proof without executing or transferring any result', async () => {
  const signal = new AbortController();
  const reproveSource = jest.fn(async () => true);
  const proof = { current: () => true, dispose: jest.fn() };
  const staged = stageLiveResponsesResults({
    signal: signal.signal,
    proof,
    scope: { functionIds: ['pending'], current: () => true },
    results: [
      {
        id: 'pending',
        output: 'synthetic',
        current: () => true,
        reproveSource,
      },
    ],
  });
  signal.abort();
  const handoff = jest.fn(async () => {});
  await staged.admit(handoff);
  expect(reproveSource).not.toHaveBeenCalled();
  expect(handoff).not.toHaveBeenCalled();
  expect(proof.dispose).toHaveBeenCalledTimes(1);
});

test.each([
  { expected: ['first'] },
  { expected: ['second', 'first'] },
  { expected: ['first', 'foreign'] },
])(
  'rejects a result set outside the exact response order (%j)',
  async ({ expected }) => {
    const reproveSource = jest.fn(async () => true);
    const dispose = jest.fn();
    const staged = stageLiveResponsesResults({
      signal: new AbortController().signal,
      proof: { current: () => true, dispose },
      scope: { functionIds: expected, current: () => true },
      results: ['first', 'second'].map(id => ({
        id,
        output: id,
        current: () => true,
        reproveSource,
      })),
    });
    const submit = jest.fn(async () => {});
    await staged.admit(submit);
    expect(reproveSource).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);
  },
);

test.each(['owner replaced', 'result revoked', 'stop'] as const)(
  'a held batch continuation rechecks every output after %s',
  async mode => {
    const stop = new AbortController();
    let ownerCurrent = true;
    let secondCurrent = true;
    const dispose = jest.fn();
    const staged = stageLiveResponsesResults({
      signal: stop.signal,
      proof: { current: () => true, dispose },
      scope: { functionIds: ['first', 'second'], current: () => ownerCurrent },
      results: [
        {
          id: 'first',
          output: 'synthetic first',
          current: () => true,
          reproveSource: async () => true,
        },
        {
          id: 'second',
          output: 'synthetic second',
          current: () => secondCurrent,
          reproveSource: async () => true,
        },
      ],
    });
    const continuation = jest.fn();
    await staged.admit(async (approved, current) => {
      expect(approved).toHaveLength(2);
      expect(current()).toBe(true);
      await Promise.resolve();
      if (mode === 'owner replaced') ownerCurrent = false;
      if (mode === 'result revoked') secondCurrent = false;
      if (mode === 'stop') {
        expect(dispose).not.toHaveBeenCalled();
        stop.abort();
        expect(dispose).toHaveBeenCalledTimes(1);
        // The handoff is still active when Stop releases the protected lease.
        await Promise.resolve();
        expect(dispose).toHaveBeenCalledTimes(1);
      }
      if (current()) continuation();
    });
    expect(continuation).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);
  },
);
