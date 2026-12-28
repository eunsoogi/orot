import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import {
  readPossibilityOriginal,
  validPossibilityArtifactFields,
  validPossibilityOriginalArtifact,
  type StoredPossibilityOriginal,
} from './possibilityOriginalReceipt';

export type StoredOverviewPossibilityOriginal = Readonly<{
  readonly report: StoredPossibilityOriginal;
  readonly provenance: string;
}>;

/** Display-only proof accepts health records, reviewed memories, literature and
 * public web pages, never a generated AI artifact. */
export const allowedOverviewCitationKinds: ReadonlySet<unknown> = new Set([
  'personal_record',
  'reviewed_memory',
  'external_medical',
]);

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
  if (
    !Array.isArray(sources) ||
    !sources.length ||
    sources.some(source => source?.kind === 'conversation_photo') ||
    !Array.isArray(citations) ||
    !citations.length ||
    citations.some(
      reference => !allowedOverviewCitationKinds.has(reference?.sourceKind),
    )
  )
    return;
  const receipt = value as Partial<StoredOverviewPossibilityOriginal>;
  if (receipt.provenance !== fingerprint([sources, citations])) return;
  const report = readPossibilityOriginal(receipt.report, answer, true);
  if (!report) return;
  // An all-personal five-section report belongs to the strict original proof.
  const allPersonalFiveSection =
    report.sections.length === 5 &&
    sources.every(
      source => source?.reference?.sourceKind === 'personal_record',
    ) &&
    citations.every(reference => reference?.sourceKind === 'personal_record');
  return allPersonalFiveSection ? undefined : report;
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
    !validPossibilityArtifactFields(value)
  )
    return false;
  return Boolean(
    readOverviewPossibilityOriginal(
      receipt,
      value.answer as string,
      value.sources,
      value.citations,
    ),
  );
}
