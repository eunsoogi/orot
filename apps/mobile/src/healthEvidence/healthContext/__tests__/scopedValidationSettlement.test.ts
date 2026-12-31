import type { SqlExecutor } from '@orot/storage';
import {
  confirmScopedStamps,
  registerScopedValidationStamp,
  settleScopedValidation,
} from '../scopedValidationSettlement';

const owner = {};
const tx = {} as SqlExecutor;

/** Stamps of one owner that have all lapsed, as during a continuous sync. */
function lapsed(count: number, proves = true) {
  const borrow = jest.fn(async (work: (sql: SqlExecutor) => Promise<void>) =>
    work(tx),
  );
  const prove = jest.fn(async () => proves);
  let live = true;
  const checks = Array.from({ length: count }, () => {
    const check = () => false;
    registerScopedValidationStamp(check, {
      owner,
      live: () => live,
      borrow,
      prove,
    });
    return check;
  });
  return {
    checks,
    borrow,
    prove,
    retire() {
      live = false;
    },
  };
}

test('proves every lapsed stamp in one transaction', async () => {
  const stamps = lapsed(5);
  await expect(confirmScopedStamps(stamps.checks)).resolves.toBe(true);
  expect(stamps.borrow).toHaveBeenCalledTimes(1);
  expect(stamps.prove).toHaveBeenCalledTimes(5);
});

test('asks nothing while every stamp still holds', async () => {
  await expect(confirmScopedStamps([() => true])).resolves.toBe(true);
  await expect(confirmScopedStamps([])).resolves.toBe(true);
});

test.each(['changed', 'retired', 'no stamp', 'another owner'] as const)(
  'refuses lapsed evidence: %s',
  async mode => {
    const stamps = lapsed(2, mode !== 'changed');
    if (mode === 'retired') stamps.retire();
    const other = () => false;
    if (mode === 'another owner')
      registerScopedValidationStamp(other, {
        owner: {},
        live: () => true,
        borrow: stamps.borrow,
        prove: stamps.prove,
      });
    const checks =
      mode === 'no stamp' || mode === 'another owner'
        ? [...stamps.checks, other]
        : stamps.checks;
    await expect(confirmScopedStamps(checks)).resolves.toBe(false);
    expect(stamps.borrow).toHaveBeenCalledTimes(mode === 'changed' ? 1 : 0);
  },
);

test('validates twice at most although every stamp has lapsed again', async () => {
  const stamps = lapsed(3);
  const validate = jest.fn(
    async (
      final: (checks: readonly (() => boolean)[]) => boolean | Promise<boolean>,
    ) => final(stamps.checks),
  );
  await expect(
    settleScopedValidation({ sameSources: () => true, validate }),
  ).resolves.toBe(true);
  expect(validate).toHaveBeenCalledTimes(2);
  expect(stamps.borrow).toHaveBeenCalledTimes(1);
});

test('does not repeat a validation that another source refused', async () => {
  const validate = jest.fn(async () => false);
  await expect(
    settleScopedValidation({ sameSources: () => true, validate }),
  ).resolves.toBe(false);
  expect(validate).toHaveBeenCalledTimes(1);
});
