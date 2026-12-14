import { fingerprintConsentSnapshot } from '../../agent/execution/consentFingerprint';
import { fingerprint, stableJson } from './evidenceUtils';

type RevisionReceipt = { readonly asOf: string; readonly revision: string };
export type OverviewFactInput<Source> = {
  read(asOf: Date, signal: AbortSignal): Promise<Source | undefined>;
  signal: AbortSignal;
  owner: { current(): boolean; protectedDataAvailable(): Promise<boolean> };
};

/** Add a metric with its existing projection, receipt and optional pre-check.
 * Unit, rounding, comparative window and wording stay in the source's own metric policy. */
export async function prepareOverviewMetricFact<
  Source,
  Result extends { retained: RevisionReceipt },
>(
  input: OverviewFactInput<Source> & { asOf: Date },
  spec: {
    acceptsRead?: (source: Source, asOf: string) => boolean;
    project(
      source: Source,
      asOf: string,
    ):
      | {
          digestInput: unknown;
          finish(revision: string): Result | undefined;
        }
      | undefined;
  },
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
      const source = await read(new Date(asOf), demand);
      if (
        !source ||
        spec.acceptsRead?.(source, asOf) === false ||
        !(await protectedCurrent(demand))
      )
        return;
      const candidate = spec.project(source, asOf);
      if (!candidate) return;
      const digest = await fingerprintConsentSnapshot(
        stableJson(candidate.digestInput),
      );
      if (!(await protectedCurrent(demand))) return;
      return candidate.finish('sha256:' + digest);
    } catch {
      // Unknown protection, timestamp or membership never becomes a fact.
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

export async function restoreOverviewMetricFact<
  Input,
  Result extends { retained: RevisionReceipt },
  R extends RevisionReceipt,
>(
  value: unknown,
  input: Input & { now?: () => number },
  decode: (value: unknown) => R | undefined,
  prepare: (input: Input & { asOf: Date }) => Promise<Result | undefined>,
  accepts?: (receipt: R) => boolean,
) {
  const receipt = decode(value);
  if (!receipt || accepts?.(receipt) === false) return;
  const asOf = new Date(receipt.asOf);
  if (asOf.getTime() > (input.now ?? Date.now)()) return;
  const fresh = await prepare({ ...input, asOf });
  if (fresh?.retained.revision === receipt.revision) return fresh;
}

/** Validate precisely the existing timestamp and content hash fields without interpreting a metric. */
export function decodeOverviewRevisionFields(v: Record<string, unknown>) {
  if (
    typeof v.asOf !== 'string' ||
    typeof v.revision !== 'string' ||
    !/^sha256:[0-9a-f]{64}$/.test(v.revision)
  )
    return;
  const asOf = new Date(v.asOf);
  if (!Number.isFinite(asOf.getTime()) || asOf.toISOString() !== v.asOf) return;
  return { asOf: v.asOf, revision: v.revision };
}

export function decodeExactOverviewMetricReceipt<Kind extends string>(
  value: unknown,
  kind: Kind,
) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (v.kind !== kind || v.version !== 1 || Object.keys(v).length !== 4) return;
  const fields = decodeOverviewRevisionFields(v);
  if (!fields) return;
  return Object.freeze({
    kind,
    version: 1 as const,
    asOf: fields.asOf,
    revision: fields.revision,
  });
}

export function overviewDependency(record: { readonly id: string }) {
  return { id: record.id, revision: fingerprint(record) };
}

export function prepareOverviewObservationGroup<
  Fact,
  Dependencies extends readonly { readonly record: { readonly id: string } }[],
  Kind extends string,
>(
  input: OverviewFactInput<{
    readonly selectionWitness: unknown;
    readonly dependencies: Dependencies;
    readonly fact: Fact;
  }> & { asOf: Date },
  kind: Kind,
) {
  return prepareOverviewMetricFact(input, {
    project({ selectionWitness, dependencies, fact }, asOf) {
      return {
        digestInput: {
          asOf,
          selectionWitness,
          dependencies: dependencies.map(row => overviewDependency(row.record)),
          fact,
        },
        finish(revision) {
          const retained = decodeExactOverviewMetricReceipt(
            { kind, version: 1, asOf, revision },
            kind,
          );
          return retained && { retained, fact, observations: dependencies };
        },
      };
    },
  });
}
