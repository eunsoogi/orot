import { compareTimestamps } from '@orot/domain';
import { recentHealthContextWindow } from '../healthEvidence/healthContext/window';
import type { DiseaseHypothesisAnalysis } from '../diseaseHypotheses/types';
import type { HealthContextWindow } from '../healthEvidence/healthContext/types';
import { parseHealthContextScope } from '../healthEvidence/healthContext/scope';

export interface HealthSummaryRequest {
  readonly question: string;
  readonly window?: HealthContextWindow;
}

export interface HealthSummaryEvidenceCount {
  readonly supporting: number;
  readonly contrary: number;
}

/** Count a section's own stored supporting and contrary evidence. */
export function healthSummaryEvidenceCount(section: {
  readonly supportingEvidence: readonly unknown[];
  readonly contraryEvidence: readonly unknown[];
}): HealthSummaryEvidenceCount {
  return {
    supporting: section.supportingEvidence.length,
    contrary: section.contraryEvidence.length,
  };
}

/** A reference is presentation metadata, not proof that the summary exists. */
export interface HealthSummaryReference {
  readonly summaryId: string;
  readonly window: HealthContextWindow;
}

export interface HealthSummaryResult {
  readonly reference: HealthSummaryReference;
  readonly analysis: DiseaseHypothesisAnalysis;
  /** Display-only metadata; re-open source ownership only when a chip is pressed. */
  readonly archivedSummaryRevision?: string;
  readonly archivedSectionCitations?: readonly (readonly import('./savedArchivedCitations').SavedArchivedCitation[])[];
  /** Display-only evidence counts per section for a saved result whose source
   * lists stay in storage. Numbers only; never a source, title or record id. */
  readonly archivedSectionEvidenceCounts?: readonly HealthSummaryEvidenceCount[];
}

/** Use the saved result's clock, not the turn that requested it. */
export function savedHealthSummaryLauncher(result: HealthSummaryResult) {
  const saved = result.analysis.savedSummary;
  if (saved?.status !== 'saved') return undefined;
  const window = result.reference.window;
  // Only the exact canonical seven-day local range supports the shorter copy.
  // Missing/invalid calendar metadata keeps the true saved-date fallback.
  let recentSevenDays = false;
  try {
    const expected = recentHealthContextWindow(
      7,
      window.toExclusive,
      window.timeZone,
    );
    recentSevenDays =
      compareTimestamps(window.fromInclusive, expected.fromInclusive) === 0;
  } catch {
    return { createdAt: saved.createdAt, recentSevenDays: false };
  }
  return { createdAt: saved.createdAt, recentSevenDays };
}

/** Reject malformed or medication-only windows without inventing a replacement period. */
export function parseHealthSummaryWindow(
  value: unknown,
): HealthContextWindow | undefined {
  const scope = parseHealthContextScope({
    kind: 'health_context_period',
    version: 1,
    topic: 'medications',
    window: value,
  });
  return scope && !scope.window.doseHistory ? scope.window : undefined;
}

export function parseHealthSummaryReference(
  value: unknown,
): HealthSummaryReference | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return undefined;
  const record = value as Record<string, unknown>;
  const window = parseHealthSummaryWindow(record.window);
  if (
    Object.keys(record).some(key => !['summaryId', 'window'].includes(key)) ||
    typeof record.summaryId !== 'string' ||
    !record.summaryId ||
    record.summaryId.length > 256 ||
    !window
  )
    return undefined;
  return { summaryId: record.summaryId, window };
}
