import { fingerprintConsentSnapshot } from '../../agent/execution/consentFingerprint';
import type { readSelectedOverviewBodyMass } from '../../routes/overview/selectedOverviewBodyMass';
import { fingerprint, stableJson } from './evidenceUtils';

type Source = NonNullable<
  Awaited<ReturnType<typeof readSelectedOverviewBodyMass>>
>;
type Input = {
  read(asOf: Date, signal: AbortSignal): Promise<Source | undefined>;
  signal: AbortSignal;
  owner: { current(): boolean; protectedDataAvailable(): Promise<boolean> };
};

type BodyMassReceipt = Readonly<{
  kind: 'overview_body_mass';
  version: 1;
  asOf: string;
  revision: string;
}>;

/** Body mass receipts cannot alias another selected metric or a broad period. */
export function decodeOverviewBodyMassReceipt(
  value: unknown,
): BodyMassReceipt | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (
    v.kind !== 'overview_body_mass' ||
    v.version !== 1 ||
    Object.keys(v).length !== 4 ||
    typeof v.asOf !== 'string' ||
    typeof v.revision !== 'string' ||
    !/^sha256:[0-9a-f]{64}$/.test(v.revision)
  )
    return;
  const asOf = new Date(v.asOf);
  if (!Number.isFinite(asOf.getTime()) || asOf.toISOString() !== v.asOf) return;
  return Object.freeze({
    kind: 'overview_body_mass',
    version: 1,
    asOf: v.asOf,
    revision: v.revision,
  });
}

/** Rebuild the exact selected latest measurement under the current protected owner; rows
 * and the rich source stay local. A witnessed loss permanently retires use. */
export async function prepareOverviewBodyMassFact(
  input: Input & { asOf: Date },
) {
  const { owner, signal, read } = input;
  if (!Number.isFinite(input.asOf.getTime())) return;
  const asOf = input.asOf.toISOString();
  const current = (demand: AbortSignal) =>
    !signal.aborted && !demand.aborted && owner.current() === true;
  const protectedCurrent = async (demand: AbortSignal) =>
    current(demand) &&
    (await owner.protectedDataAvailable()) === true &&
    current(demand);
  const project = async (demand: AbortSignal) => {
    try {
      if (!(await protectedCurrent(demand))) return;
      const projected = await read(new Date(asOf), demand);
      if (!projected || !(await protectedCurrent(demand))) return;
      const { selectionWitness, sourceObservation, fact } = projected;
      const digest = await fingerprintConsentSnapshot(
        stableJson({
          asOf,
          selectionWitness,
          dependency: {
            id: sourceObservation.id,
            revision: fingerprint(sourceObservation),
          },
          fact,
        }),
      );
      if (!(await protectedCurrent(demand))) return;
      const retained = decodeOverviewBodyMassReceipt({
        kind: 'overview_body_mass',
        version: 1,
        asOf,
        revision: 'sha256:' + digest,
      });
      return (
        retained && {
          retained,
          fact,
          observations: [
            { kind: 'health_observation' as const, record: sourceObservation },
          ],
        }
      );
    } catch {
      // Unknown protection, timestamp or source identity never becomes a fact.
    }
  };
  const initial = await project(signal);
  if (!initial) return;
  let retired = false;
  return {
    ...initial,
    async revalidate(demand: AbortSignal) {
      if (retired) return false;
      const fresh = await project(demand);
      if (fresh?.retained.revision !== initial.retained.revision)
        retired = true;
      return !retired;
    },
  };
}

export async function restoreOverviewBodyMassFact(
  value: unknown,
  input: Input & { now?: () => number },
) {
  const receipt = decodeOverviewBodyMassReceipt(value);
  if (!receipt) return;
  const asOf = new Date(receipt.asOf);
  if (asOf.getTime() > (input.now ?? Date.now)()) return;
  const fresh = await prepareOverviewBodyMassFact({ ...input, asOf });
  if (fresh?.retained.revision === receipt.revision) return fresh;
}
