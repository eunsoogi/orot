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

// The on-device model has a smaller context than other configured providers.
// Keep the private tool and clinical policies here, not inherited standalone
// public-search, generated-artifact and unavailable fallback instructions.
const onDeviceSummaryPrompt = [
  'Summarize only supplied observations in Korean. Do not diagnose, infer risk or cause, recommend treatment or medication changes, or estimate missing values. Keep any relevant urgent safety safeguards.',
  'Cover all applicable requested topics through local-health-context: symptoms, medications, activity, steps, measurements and sleep. Use one consistent time-zone-aware period; without a requested limit omit days/window. Use local-medical-documents for relevant imported records within that period, not public search. Stop tool checks when coverage is complete.',
  'Lead with concrete facts and keep topics and relevant documents separate (up to eight sections). Preserve exact values, units, times, scopes and sources. Convert times to the display zone or label the source zone. A record count is not an amount; steps are steps, never occurrences. Compare only supplied values, never sum independent sensors, and distinguish daily sleep coverage from whole-night totals.',
  'Separate confirmed medication use, registration, prescriptions and completed doses. Missing entries never imply missed doses or nonuse. Keep recorded skips or stops and their time scope. Do not invent unavailable symptoms or treat appointments as observations.',
  'Attribute document facts to the document title and confirmed exam date, never import date. If the exam date is unknown say so. Keep exact values and report relevant search coverage gaps.',
  'Explain only material retrieval, consent, coverage or interpretation limits in plain Korean. Incomplete retrieval is not no records. For real supplied non-symptom-only coverage, use the optional coverage note only when the response schema offers it, rather than an empty symptom section.',
  'Use exact source IDs in citations, not prose. Follow the given schema and bound selector choices; use Korean titles, concise actual uncertainty notes and necessary missing facts only.',
].join(' ');

/**
 * The conversation Health Summary reads local records only: it keeps the
 * shared selectors and validators but replaces the public-search and
 * relative-period instructions of the shared summary prompt.
 */
export function localOnlyHealthSummaryTask(
  providerId: string,
  registry?: LocalEvidenceReferenceRegistry,
) {
  const original = healthSummaryTaskForProvider(providerId);
  const onDevice = providerId === APPLE_PROVIDER_ID;
  return withSummaryHealthPromptWitness(
    {
      ...original,
      ...(onDevice
        ? {
            createResultSchema(input: TaskResponderInput) {
              const schema = original.createResultSchema(input);
              if (canProveSummarySymptomCoverage(input.evidence.items))
                return schema;
              // Guided generation must not offer a supplied-subset note which
              // the existing validator cannot prove. Do not drop an invalid reply.
              const properties = { ...(schema.properties as JsonObject) };
              delete properties.coverageNotes;
              return { ...schema, properties };
            },
          }
        : {}),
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
        'Read stored health topics in one admitted period. Omit days/window for all history; explicit ISO intervals are half-open in an IANA zone. No HealthKit refresh. Separate sensors and report workout overlap without inferring causes. Dose history is medications-only; follow hasMore.',
    },
    {
      ...documents,
      description:
        'After local-health-context sets the period, search the user’s imported documents by topic, test or title. Keep exact excerpt values and coverage limits. Use confirmed exam date, never import date; state when exam date is unconfirmed.',
    },
  ];
}
