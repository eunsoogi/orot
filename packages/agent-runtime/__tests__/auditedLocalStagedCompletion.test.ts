import { mounted } from './auditedLocalStagedCompletionFixture';

const repeated = ['scout', 'read:1', 'drain:call:1', 'scout', 'read:2', 'drain:call:2'];

test('measures and completes from the current seed if the fresh scout needs no read', async () => {
  const out = await mounted('seed');
  expect(out.sequence).toEqual(['scout', 'final']);
  expect(out.result).toMatchObject({ status: 'result', value: 'bounded' });
});

test('uses the exact drained callback and verified repeat rather than another scout', async () => {
  const out = await mounted('repeat');
  expect(out.sequence).toEqual([...repeated, 'final']);
  expect(out.result).toMatchObject({ status: 'result', value: 'bounded' });
  expect(out.search).toHaveBeenCalledTimes(2);
  expect(out.proof).toHaveBeenCalledTimes(1);
  expect(out.proof).toHaveBeenCalledWith(
    expect.objectContaining({
      toolId: 'local-health-context',
      operationRunId: 'synthetic-staged-completion',
      operationKey: 'tool-2',
      normalizedInput: { period: 'first' },
      batch: expect.objectContaining({ items: [] }),
    }),
  );
  expect(out.bridge.generate).toHaveBeenCalledTimes(out.calls.length);
  expect(out.bridge.stream).not.toHaveBeenCalled();
});

test.each(['distinct', 'raw_changed', 'prose', 'noncoverage', 'proof_false'] as const)(
  'preserves a separate research decision after %s',
  async (mode) => {
    const out = await mounted(mode);
    expect(out.sequence).toEqual([...repeated, 'scout', 'final']);
    expect(out.result).toMatchObject({ status: 'result', value: 'bounded' });
    expect(out.search).toHaveBeenCalledTimes(2);
    expect(out.proof).toHaveBeenCalledTimes(mode === 'proof_false' ? 1 : 0);
  },
);

test('a material gap cannot authorize even a scout-ready result', async () => {
  const out = await mounted('gap');
  expect(out.sequence).toEqual([...repeated, 'scout']);
  expect(out.proof).not.toHaveBeenCalled();
  expect(out.result.status).toBe('needs_clarification');
});

test.each(['deadline', 'stale', 'no_fit', 'unknown_count'] as const)(
  'does not dispatch after %s',
  async (mode) => {
    const out = await mounted(mode);
    expect(out.sequence).toEqual(repeated);
    expect(out.result.status).not.toBe('result');
    expect(out.bridge.generate).toHaveBeenCalledTimes(out.calls.length);
    expect(out.bridge.stream).not.toHaveBeenCalled();
  },
);

test('a provider refusal does not enter convergence, retry or fallback', async () => {
  const out = await mounted('refuse');
  expect(out.sequence).toEqual(repeated.slice(0, 5));
  expect(out.result).toMatchObject({ status: 'unavailable', providerErrorCode: 'safety_refusal' });
  expect(out.search).toHaveBeenCalledTimes(1);
  expect(out.bridge.generate).toHaveBeenCalledTimes(out.calls.length);
  expect(out.bridge.stream).not.toHaveBeenCalled();
});

test('an ordinary native tool callback keeps its normal same-request continuation', async () => {
  const out = await mounted('ordinary');
  expect(out.sequence).toEqual(['read:1', 'final']);
  expect(out.calls[0]?.toolChoice).toBeUndefined();
  expect(out.bridge.stream).toHaveBeenCalledTimes(2);
  expect(out.bridge.generate).not.toHaveBeenCalled();
  expect(out.result.status).toBe('result');
});

test.each(['wrong_route', 'wrong_owner', 'no_seed', 'no_coverage_seed'] as const)(
  'does not admit %s before the first model request',
  async (mode) => {
    const out = await mounted(mode);
    expect(out.sequence).toEqual([]);
    expect(out.result.status).not.toBe('result');
  },
);
