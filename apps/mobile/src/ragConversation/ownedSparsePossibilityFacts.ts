import type { EvidenceItem, TaskResponderInput } from '@orot/agent-runtime';
import type { LocalEvidenceIdentityResolver } from '../aiFeatures/integration/deletionAwareEvidence';
import { materialFieldValue } from '../aiFeatures/integration/materialWords';
import { parseHealthContextScope } from '../healthEvidence/healthContext/scope';
import { HEALTH_CONTEXT_TOPICS } from '../healthEvidence/healthContext/types';
import { t } from '../i18n';
import {
  readBoundPossibilityProjection,
  renderBoundPossibilityObservation,
} from './possibilityBoundMedicationNarrative';
import { hasUnsupportedClinicalClaim } from './clinicalClaimValidation';
import { isObject } from './taskHistory';

type Focus = 'symptom_timing' | 'measurement_context';
type Fact = { readonly focus: Focus; readonly rendered: string };

/** Apply only to the known sparse shape from this exact local read: an
 * isolated symptom and/or a single measurement series without two observed
 * comparison windows, and no other positive local topic. Unknown shapes,
 * comparative/multiple observations and clinical sources keep their prior contract. */
export function ownedSparsePossibilityFacts(
  input: TaskResponderInput,
  owns: (item: EvidenceItem) => boolean,
  resolve: LocalEvidenceIdentityResolver,
) {
  const facts: Fact[] = [];
  const seen = new Set<string>();
  let range: readonly string[] | undefined;
  for (const item of input.evidence.items) {
    const original = owns(item) ? resolve(item) : undefined;
    const scope = parseHealthContextScope(original?.locator);
    const row = readBoundPossibilityProjection(
      item.content,
      'health_context: ',
    );
    if (
      original?.sourceKind !== 'personal_record' ||
      !original.sourceId.startsWith('health-context-') ||
      !scope ||
      scope.window.doseHistory ||
      !row ||
      row.topic !== scope.topic ||
      seen.has(scope.topic) ||
      row.detailRowsOmitted ||
      row.omittedRecentSymptomEntries ||
      row.omittedSensorSeriesByConcept
    )
      return;
    seen.add(scope.topic);
    const { fromInclusive, toExclusive, timeZone } = scope.window;
    const next = [fromInclusive, toExclusive, timeZone];
    if (range && range.some((part, index) => part !== next[index])) return;
    range = next;
    const selection = classifySparseTopic(scope.topic, row);
    if (selection === 'not_sparse') return;
    if (!selection) continue;
    const rendered = renderBoundPossibilityObservation(item, resolve, true);
    if (!rendered) return;
    // A source note may quote medical advice. Keep its exact protected citation,
    // but do not republish its wording or lose the other verified observations.
    facts.push({
      focus: selection,
      rendered:
        selection === 'symptom_timing' &&
        hasUnsupportedClinicalClaim(rendered, input)
          ? t('ragConversation.possibilityBoundSymptomRecorded')
          : rendered,
    });
  }
  if (!facts.length || HEALTH_CONTEXT_TOPICS.some(topic => !seen.has(topic)))
    return;
  return facts;
}

function classifySparseTopic(
  topic: (typeof HEALTH_CONTEXT_TOPICS)[number],
  row: Record<string, unknown>,
): Focus | 'not_sparse' | undefined {
  switch (topic) {
    case 'medications':
      return Array.isArray(row.medications) &&
        row.medications.every(
          item =>
            isObject(item) &&
            materialFieldValue(item, 'taken') === 0 &&
            materialFieldValue(item, 'skipped') === 0 &&
            item.otherDoseRecords === 0,
        )
        ? undefined
        : 'not_sparse';
    case 'activity':
      return Array.isArray(row.quantities) && !row.quantities.length
        ? undefined
        : 'not_sparse';
    case 'sleep':
      return isObject(row.sleep) && row.sleep.recordedDays === 0
        ? undefined
        : 'not_sparse';
    case 'symptoms': {
      const value = row.symptoms;
      if (!isObject(value) || !Array.isArray(value.latest)) return 'not_sparse';
      if (value.entryCount === 0 && value.latest.length === 0) return;
      return value.entryCount === 1 && value.latest.length === 1
        ? 'symptom_timing'
        : 'not_sparse';
    }
    case 'measurements': {
      if (!Array.isArray(row.quantities)) return 'not_sparse';
      if (!row.quantities.length) return;
      const [series, extra] = row.quantities;
      return !extra &&
        isObject(series) &&
        isObject(series.comparison) &&
        series.comparison.difference === null &&
        Number.isSafeInteger(series.sampleCount) &&
        Number(series.sampleCount) > 0
        ? 'measurement_context'
        : 'not_sparse';
    }
  }
}

/** Conclusions and scope statements are app-owned in the sparse lane, not
 * repaired by deleting words from generated prose. The model may select only
 * a question that corresponds to a verified type actually present. */
export function sparsePossibilityReport(facts: readonly Fact[], focus: string) {
  if (!facts.some(fact => fact.focus === focus)) return;
  return {
    observations: facts.map(fact => fact.rendered).join('\n'),
    explanations: t('ragConversation.possibilityBoundNoFinding'),
    evidence: t('ragConversation.possibilityBoundEvidence'),
    unknowns: t('ragConversation.possibilityBoundUnknowns'),
    nextSteps: t(
      focus === 'symptom_timing'
        ? 'ragConversation.possibilitySparseSymptomQuestion'
        : 'ragConversation.possibilitySparseMeasurementQuestion',
    ),
  };
}
