import type { SqlExecutor } from '@orot/storage';

type Stamp = Readonly<{
  owner: object;
  live(): boolean;
  /** One exclusive transaction of the same native owner. */
  borrow(operation: (tx: SqlExecutor) => Promise<void>): Promise<void>;
  /** Reprove the original evidence under its original event witness. */
  prove(tx: SqlExecutor): Promise<boolean>;
}>;
type Current = () => boolean;
const stamps = new WeakMap<Current, Stamp>();

/** Only a positively proved original native read registers a settlement
 * capability. A boolean validator alone cannot grant it. */
export function registerScopedValidationStamp(current: Current, stamp: Stamp) {
  stamps.set(current, stamp);
}

/** A stamp holds only until the next committed record of any kind. When one
 * has lapsed, reprove every original together in one exclusive transaction:
 * no writer can lapse the first while the last is still being read, so this
 * answers once instead of chasing an ongoing sync. */
export async function confirmScopedStamps(
  checks: readonly Current[],
): Promise<boolean> {
  if (checks.every(check => check())) return true;
  const issued = checks.flatMap(check => stamps.get(check) ?? []);
  const unissued = checks.filter(check => !stamps.has(check));
  const first = issued[0];
  const live = () =>
    unissued.every(check => check()) && issued.every(stamp => stamp.live());
  if (!first || issued.some(stamp => stamp.owner !== first.owner) || !live())
    return false;
  let proved = false;
  try {
    await first.borrow(async tx => {
      for (const stamp of issued) if (!(await stamp.prove(tx))) return;
      proved = true;
    });
  } catch {
    return false;
  }
  return proved && live();
}

/** Run the complete local validation at most twice. A write during the first
 * pass may also have changed a source without a stamp, so the second pass
 * reads them all again and then reproves the lapsed stamps together. */
export async function settleScopedValidation(input: {
  sameSources(): boolean;
  validate(
    final: (checks: readonly Current[]) => boolean | Promise<boolean>,
  ): Promise<boolean>;
}): Promise<boolean> {
  if (!input.sameSources()) return false;
  let checks: readonly Current[] = [];
  const same = () => checks.every(check => check());
  const first = await input.validate(value => {
    checks = value;
    return same();
  });
  if (!input.sameSources()) return false;
  if (first && same()) return true;
  // Something other than a lapsed stamp refused the evidence.
  if (same()) return false;
  if (!checks.every(check => check() || stamps.get(check)?.live()))
    return false;
  return (await input.validate(confirmScopedStamps)) && input.sameSources();
}
