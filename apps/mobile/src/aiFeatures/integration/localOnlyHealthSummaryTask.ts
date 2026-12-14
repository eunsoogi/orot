import { t } from '../../i18n';
import { deferBoundSymptomDescriptions } from './healthSummarySymptomSelectorPrompt';
import type {
  EvidenceSearchTool,
  TaskResponderInput,
} from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import { canProveSummarySymptomCoverage } from '../../diseaseHypotheses/summaryCoverageNotes';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { withSummaryHealthPromptWitness } from './summaryHealthPromptWitness';
import { healthSummaryTaskForProvider } from '../../diseaseHypotheses/partitionedSymptomSummaryTask';
import type { SummaryDiagnosticFeature } from '../../diseaseHypotheses/summaryEmptySectionDiagnostic';

// The on-device model has a smaller context than other configured providers.
// Keep the private tool and clinical policies here, not inherited standalone
// public-search, generated-artifact and unavailable fallback instructions.
// Keep task policy once. Tool descriptions below specify invocation and input
// semantics, not output policies already given to the same on-device model.
const onDeviceSummaryPrompt = [
  'Summarize only supplied records in Korean, facts first. Do not diagnose, infer risk or cause, recommend treatment or medication changes, or estimate missing values. Retain relevant urgent safeguards.',
  'Cover all applicable requested topics via local-health-context: symptoms, medications, activity, steps, measurements and sleep. Use one time-zone-aware period; without a requested limit omit days/window. Use local-medical-documents for relevant imports in that period, not public search. Stop tool checks when coverage is complete.',
  'Separate topics and documents (up to eight sections). Preserve exact values, units, times and scopes. Convert times to the display zone or name the source zone. Counts are not amounts; never label steps as occurrences. Compare supplied values only; never sum independent sensors. Separate daily sleep coverage from whole-night totals.',
  'Distinguish confirmed use, registration, prescriptions and completed doses. Keep recorded skips/stops and their periods; missing entries do not imply missed doses or nonuse. Do not invent symptoms or count appointments as observations.',
  'Give the document title and confirmed exam date (never the import date); state if unknown. Report material search coverage gaps and retrieval, consent or interpretation limits. Incomplete retrieval is not no records.',
  'For supported non-symptom-only coverage, use the optional coverage note only if offered, not an empty symptom section. Use exact source IDs in citations, not prose; follow schema selections and report only actual uncertainty and necessary missing facts.',
].join(' ');

/**
 * The conversation Health Summary reads local records only: it keeps the
 * shared selectors and validators but replaces the public-search and
 * relative-period instructions of the shared summary prompt.
 */
export function localOnlyHealthSummaryTask(
  providerId: string,
  registry?: LocalEvidenceReferenceRegistry,
  diagnosticFeature?: SummaryDiagnosticFeature,
) {
  const original = healthSummaryTaskForProvider(providerId, diagnosticFeature);
  const onDevice = providerId === APPLE_PROVIDER_ID;
  return withSummaryHealthPromptWitness(
    {
      ...original,
      createMessages(input: TaskResponderInput) {
        const messages = original.createMessages(input);
        if (input.request !== t('conversationIntent.healthSummary'))
          return messages;
        return deferBoundSymptomDescriptions(
          messages,
          input,
          original.createResultSchema(input),
        );
      },
      createResultSchema(input: TaskResponderInput) {
        const schema = original.createResultSchema(input);
        if (canProveSummarySymptomCoverage(input.evidence.items)) return schema;
        // The service only offers notes its evidence validator can prove,
        // regardless of which transport encodes the response schema.
        const properties = { ...(schema.properties as JsonObject) };
        delete properties.coverageNotes;
        return { ...schema, properties };
      },
      // Keep the existing result validator and bound sources.
      systemPrompt: onDevice
        ? onDeviceSummaryPrompt
        : original.systemPrompt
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

/** Keep the existing local tool capabilities and parameter schemas. Only the
 * on-device private Summary uses this shorter SDK-facing description. */
export function toolsForProvider(
  selected: { readonly provider: { readonly id: string } },
  health: EvidenceSearchTool,
  documents: EvidenceSearchTool,
): readonly EvidenceSearchTool[] {
  if (selected.provider.id !== APPLE_PROVIDER_ID) return [health, documents];
  return [
    {
      ...health,
      description:
        'Read stored health topics (no HealthKit refresh). Explicit ISO intervals are half-open in an IANA zone. Report workout overlap. Dose history is medications-only; follow hasMore.',
    },
    {
      ...documents,
      description:
        'After local-health-context sets the period, search imported documents by topic, test or title.',
    },
  ];
}
