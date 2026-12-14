import { observedRecordAnswerPolicy } from '../../agent/execution/observedRecordAnswerPolicy';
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

// The private Summary service offers only its two local tools, regardless of
// the selected adapter. Keep policy here once; standalone/public summaries
// retain their separate instructions and contracts.
const privateSummaryPrompt = [
  observedRecordAnswerPolicy,
  'Supplied facts only, in Korean. No diagnosis, risk/causal inference, treatment/dose advice, or invented values.',
  'Use local-health-context for all applicable requested topics: symptoms, medication, activity, steps, measurements, sleep. Use one zoned period; omit bounds for all imported history unless requested. Use local-medical-documents for relevant imports in that period. Stop at sufficient coverage.',
  'At most eight topic/document sections with observed values, units and scopes. Keep times in display or named source zone. Counts, amounts and steps differ. Never merge sensor sums or show raw sleep codes. Separate daily coverage from whole-night totals.',
  'Separate doses, confirmed use, registration and prescriptions. Keep dated stops/skips. Do not infer missed doses/nonuse or invent symptoms; appointments are not observations.',
  'Document title and confirmed exam date, not import date; say if unknown. Keep retrieval/consent failure distinct from checked-empty.',
  'Use offered supported non-symptom coverage notes only; no empty symptom section. Follow selectors; cite exact IDs, never in prose. Only material uncertainty.',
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
      systemPrompt: privateSummaryPrompt,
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
