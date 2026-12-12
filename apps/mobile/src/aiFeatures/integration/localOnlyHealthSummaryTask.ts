import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { withSummaryHealthPromptWitness } from './summaryHealthPromptWitness';
import { healthSummaryTaskForProvider } from '../../diseaseHypotheses/partitionedSymptomSummaryTask';

/**
 * The conversation Health Summary reads local records only: it keeps the
 * shared schema and validators but replaces the public-search and
 * relative-period instructions of the shared summary prompt.
 */
export function localOnlyHealthSummaryTask(
  providerId: string,
  registry?: LocalEvidenceReferenceRegistry,
) {
  const original = healthSummaryTaskForProvider(providerId);
  return withSummaryHealthPromptWitness(
    {
      ...original,
      // Keep the existing schema and result validator while removing legacy public-search and relative-period instructions.
      systemPrompt: original.systemPrompt
        .replace(
          'For this broad summary prefer local-health-context with detail=summary across all available topics. Omit days/window unless the user requested a narrower period so all available imported history is included. It aggregates the whole period, not a few recent samples. If unavailable, use the personal-record tool with view=health_overview.',
          'Use local-health-context for the requested period. Select one time-zone-aware window or relative period only when requested and keep it across every topic; without a requested period omit days/window to include all available imported history.',
        )
        .replace(
          'The request includes both a personal-record summary and public medical context explaining the recorded concepts. After searching personal records, use the public medical literature tool for related general concepts. Queries must contain only generic medical concepts, never names, identifiers or verbatim private records.',
          'This request contains local records only. Do not search for public medical context.',
        ),
      requiredToolEvidenceKinds: ['personal_record' as const],
      allowBoundedExternalEvidence: false,
    },
    providerId,
    registry,
  );
}
