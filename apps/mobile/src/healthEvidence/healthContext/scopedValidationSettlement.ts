import { proveWithSettledScopedEpoch } from './scopedEvidenceSettlement';

type Stamp = Readonly<{
  owner: object;
  epoch: number;
  signal: AbortSignal;
  live(): boolean;
  settledEpoch(): number | undefined;
  waitForSettlement(signal: AbortSignal): Promise<boolean>;
}>;
type Current = () => boolean;
const stamps = new WeakMap<Current, Stamp>();

/** Only a positively proved original, non-borrowed native read registers a
 * settlement capability. A boolean validator alone cannot grant it. */
export function registerScopedValidationStamp(current: Current, stamp: Stamp) {
  stamps.set(current, stamp);
}

/** Recheck the complete existing local validation, not just a final digest,
 * when a genuinely advanced native epoch invalidates its final stamp. */
export async function settleScopedValidation(input: {
  sameSources(): boolean;
  validate(final: (checks: readonly Current[]) => boolean): Promise<boolean>;
}): Promise<boolean> {
  let rejected: readonly Current[] = [];
  const validate = async () => {
    rejected = [];
    if (!input.sameSources()) return false;
    let final: readonly Current[] = [];
    const result = await input.validate(checks => {
      final = checks;
      rejected = checks.filter(check => !check());
      return rejected.length === 0;
    });
    if (result) rejected = final.filter(check => !check());
    return result && !rejected.length && input.sameSources();
  };
  if (await validate()) return true;
  if (!rejected.length || !input.sameSources()) return false;
  const original = rejected.map(check => stamps.get(check));
  const first = original[0];
  if (!first || original.some(stamp => !stamp || stamp.owner !== first.owner))
    return false;
  const live = () =>
    input.sameSources() && original.every(stamp => stamp?.live())
      ? ('current' as const)
      : ('changed' as const);
  const previous = Math.max(...original.map(stamp => stamp!.epoch));
  const status = await proveWithSettledScopedEpoch({
    signal: first.signal,
    initialEpoch: previous,
    mayWait: true,
    live,
    settledEpoch: first.settledEpoch,
    waitForSettlement: first.waitForSettlement,
    async attempt(epoch) {
      if (epoch <= previous) return 'unavailable';
      if (await validate()) return 'current';
      if (
        !rejected.length ||
        rejected.some(check => {
          const stamp = stamps.get(check);
          return !stamp || stamp.owner !== first.owner || !stamp.live();
        })
      )
        return 'changed';
      return 'unavailable';
    },
  });
  return status === 'current';
}
