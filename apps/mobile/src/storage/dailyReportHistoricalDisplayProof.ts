import type { DailyReportContext } from '@orot/domain';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';

declare const historicalProofBrand: unique symbol;
export type DailyReportHistoricalDisplayProof = {
  readonly [historicalProofBrand]: true;
};
const proofs = new WeakMap<DailyReportHistoricalDisplayProof, string>();

type Candidate = {
  readonly runId: string;
  readonly context: DailyReportContext;
  readonly report: unknown;
};

/** A fresh service dispatch may attest the exact frozen facts and output,
 * not an old save/retry DTO. Reproof may advance only the live mutation
 * clock and local snapshot token; the actual dispatched membership is fixed. */
export function attestDailyReportHistoricalDisplay(candidate: Candidate) {
  const proof = {} as DailyReportHistoricalDisplayProof;
  proofs.set(proof, signature(candidate));
  return proof;
}

export function hasDailyReportHistoricalDisplayProof(
  proof: DailyReportHistoricalDisplayProof | undefined,
  candidate: Candidate,
) {
  return proof !== undefined && proofs.get(proof) === signature(candidate);
}

function signature({ runId, context, report }: Candidate) {
  const { sourceSnapshot, ...fixed } = context;
  return stableJson([
    runId,
    fixed,
    sourceSnapshot.records,
    sourceSnapshot.coverage,
    sourceSnapshot.deletionGeneration,
    report,
  ]);
}
