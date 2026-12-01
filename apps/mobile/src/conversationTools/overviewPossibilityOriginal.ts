import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import {
  readPossibilityOriginal,
  validPossibilityOriginalArtifact,
  type StoredPossibilityOriginal,
} from './possibilityOriginalReceipt';

export type StoredOverviewPossibilityOriginal = Readonly<{
  readonly report: StoredPossibilityOriginal;
  readonly provenance: string;
}>;

/** Bind the validated result's exact sections to the full saved lineage. This
 * receipt is for same-session Overview display only, never a local original. */
export function storeOverviewPossibilityOriginal(
  report: StoredPossibilityOriginal,
  sources: unknown,
  citations: unknown,
): StoredOverviewPossibilityOriginal {
  return { report, provenance: fingerprint([sources, citations]) };
}

export function readOverviewPossibilityOriginal(
  value: unknown,
  answer: string,
  sources: unknown,
  citations: unknown,
) {
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 2)
    return;
  // Non-personal dependencies never become visible citations or photo authority.
  if (
    !Array.isArray(sources) ||
    sources.some(source => source?.kind === 'conversation_photo') ||
    !sources.some(
      source => source?.reference?.sourceKind !== 'personal_record',
    ) ||
    !Array.isArray(citations) ||
    !citations.length ||
    citations.some(reference => reference?.sourceKind !== 'personal_record')
  )
    return;
  const receipt = value as Partial<StoredOverviewPossibilityOriginal>;
  if (receipt.provenance !== fingerprint([sources, citations])) return;
  return readPossibilityOriginal(receipt.report, answer);
}

export function validOverviewPossibilityOriginalArtifact(
  value: Record<string, unknown>,
) {
  const receipt = value.possibilityOverviewOriginal;
  if (receipt === undefined) return validPossibilityOriginalArtifact(value);
  if (
    !receipt ||
    typeof receipt !== 'object' ||
    value.possibilityOriginal !== undefined ||
    typeof value.answer !== 'string'
  )
    return false;
  return (
    validPossibilityOriginalArtifact({
      ...value,
      possibilityOriginal: (
        receipt as Partial<StoredOverviewPossibilityOriginal>
      ).report,
    }) &&
    Boolean(
      readOverviewPossibilityOriginal(
        receipt,
        value.answer,
        value.sources,
        value.citations,
      ),
    )
  );
}
