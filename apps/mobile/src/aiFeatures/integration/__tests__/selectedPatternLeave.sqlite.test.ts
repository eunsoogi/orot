import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { openDailyPatterns } from '../testSupport/dailyPatternRun';

afterEach(() => jest.restoreAllMocks());

/** Leave in the first turn the screen gets once `step` has started. The
 * database answers at once, so only the comparison itself can give a turn. */
async function leaveDuring(
  step: 'registerSensitiveIdentifier' | 'revalidateEvidence',
  how: 'stop' | 'another screen',
) {
  const f = await openDailyPatterns({ stepPackets: 20 });
  try {
    const plan = (await f.offered(8)).find(
      ({ exposure, outcome }) =>
        exposure === 'steps' && outcome === 'body-mass',
    )!;
    const controller = new AbortController();
    let shown = true;
    let left = false;
    let before = 0;
    let after = 0;
    const registry = LocalEvidenceReferenceRegistry.prototype as unknown as {
      [name in typeof step]: (...input: unknown[]) => unknown;
    };
    const real = registry[step];
    jest.spyOn(registry, step).mockImplementation(function (
      this: unknown,
      ...input: unknown[]
    ) {
      if (before + after === 0)
        setTimeout(() => {
          left = true;
          if (how === 'stop') controller.abort();
          else shown = false;
        }, 0);
      if (left) after++;
      else before++;
      return real.apply(this, input);
    });
    const outcome = await f.launch(plan, 8, {
      signal: controller.signal,
      isCurrent: () => shown,
    });
    return { outcome, before, after, modelCalls: f.generate.mock.calls.length };
  } finally {
    f.sqlite.close();
  }
}

test.each(['stop', 'another screen'] as const)(
  'leaving by %s while many records are prepared ends the comparison at once',
  async how => {
    const run = await leaveDuring('registerSensitiveIdentifier', how);
    expect(run.outcome).toEqual({ status: 'cancelled' });
    // 1,120 step records and 56 weights: only the first step was handled.
    expect(run.before).toBeLessThan(200);
    expect(run.after).toBe(0);
    expect(run.modelCalls).toBe(0);
  },
);

test.each(['stop', 'another screen'] as const)(
  'leaving by %s while the counted days are checked never asks the model',
  async how => {
    const run = await leaveDuring('revalidateEvidence', how);
    expect(run.outcome).toEqual({ status: 'cancelled' });
    // Leaving a screen also stops its signal, which ends the checks early.
    if (how === 'stop') expect(run.after).toBeLessThanOrEqual(1);
    expect(run.modelCalls).toBe(0);
  },
);
