import { modelWireWithoutSelectedPeriod } from '../testSupport/healthPatternToolsFixture';
import { selectedPatternServiceFixture as fixture } from '../testSupport/selectedPatternServiceFixture';

test.each([false, true])(
  'opening never reads; exact selection uses the common consent path (remote=%s)',
  async remote => {
    const f = fixture(remote);
    expect(f.prepare()).toBe(true);
    expect(f.reads).not.toHaveBeenCalled();
    expect(f.selectedAi).not.toHaveBeenCalled();
    const context = { signal: f.signal, isCurrent: f.isCurrent };
    await expect(f.service.launch(f.untouched, context)).resolves.toEqual({
      status: 'cancelled',
    });
    expect(f.reads).not.toHaveBeenCalled();
    const result = await f.service.launch(f.question, context);
    expect(f.reads).toHaveBeenCalledTimes(1);
    expect(f.generate).toHaveBeenCalledTimes(1);
    expect(f.authorize).toHaveBeenCalledTimes(remote ? 1 : 0);
    expect(result).toMatchObject({
      status: 'ready',
      presentation: 'difference-first',
      comparison: {
        outcomeDifference: 3,
        lower: { mean: 70, count: 4 },
        upper: { mean: 73, count: 4 },
      },
    });
    if (result.status !== 'ready')
      throw new Error('Missing synthetic app-computed result');
    expect(result.references).toHaveLength(16);
    const sent = modelWireWithoutSelectedPeriod(
      f.generate.mock.calls,
      f.window,
    );
    expect(sent).not.toContain('private-synthetic-id');
    expect(sent).not.toContain('Raw synthetic note');
    expect(sent).not.toContain('2035-01-');
    await expect(f.service.launch(f.question, context)).resolves.toEqual({
      status: 'cancelled',
    });
    expect(f.prepare()).toBe(false);
  },
);

test('a retired selection prevents dispatch; a record changed after the start does not', async () => {
  const before = fixture();
  expect(before.prepare()).toBe(true);
  before.retire();
  await expect(
    before.service.launch(before.question, {
      signal: before.signal,
      isCurrent: () => true,
    }),
  ).resolves.toEqual({ status: 'cancelled' });
  expect(before.reads).not.toHaveBeenCalled();
  const after = fixture();
  expect(after.prepare()).toBe(true);
  after.revoke();
  await expect(
    after.service.launch(after.question, {
      signal: after.signal,
      isCurrent: after.isCurrent,
    }),
  ).resolves.toMatchObject({ status: 'ready' });
  expect(after.reads).toHaveBeenCalledTimes(1);
  expect(after.generate).toHaveBeenCalledTimes(1);
});

test('same native selection label does not readmit a retired physical selection witness', async () => {
  const f = fixture();
  let reading!: () => void;
  const waiting = new Promise<void>(resolve => {
    reading = resolve;
  });
  let release!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  const original = f.reads.getMockImplementation()!;
  f.reads.mockImplementationOnce(async (plan, scope) => {
    const result = await original(plan, scope);
    reading();
    await gate;
    return result;
  });
  const context = { signal: f.signal, isCurrent: f.isCurrent };
  expect(f.prepare()).toBe(true);
  const old = f.service.launch(f.question, context);
  await waiting;
  f.replaceAndRestoreSelection();
  release();
  await expect(old).resolves.toEqual({ status: 'cancelled' });
  expect(f.generate).not.toHaveBeenCalled();
  const newQuestion = { ...f.question };
  expect(f.prepare(newQuestion)).toBe(true);
  await expect(f.service.launch(newQuestion, context)).resolves.toMatchObject({
    status: 'ready',
  });
  expect(f.generate).toHaveBeenCalledTimes(1);
});

test('exact off-device scope denied by shared consent does not send or persist', async () => {
  const f = fixture(true);
  f.authorize.mockResolvedValueOnce('renewal_required');
  expect(f.prepare()).toBe(true);
  await expect(
    f.service.launch(f.question, { signal: f.signal, isCurrent: f.isCurrent }),
  ).resolves.toEqual({ status: 'denied' });
  expect(f.authorize).toHaveBeenCalledTimes(1);
  expect(f.generate).not.toHaveBeenCalled();
});
