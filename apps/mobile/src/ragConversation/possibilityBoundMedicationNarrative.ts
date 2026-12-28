import type { EvidenceItem } from '@orot/agent-runtime';
import type { LocalEvidenceIdentityResolver } from '../aiFeatures/integration/deletionAwareEvidence';
import { materialValues } from '../aiFeatures/integration/materialValues';
import { t } from '../i18n';
import {
  datedEvidence,
  renderBoundMeasurement,
} from './possibilityMeasurementPresentation';
import {
  parseHealthContextScope,
  type HealthContextScope,
} from '../healthEvidence/healthContext/scope';
import { citedDoses } from './possibilityIntakeEvidence';
import { isObject } from './taskHistory';

export function readBoundPossibilityProjection(
  content: string,
  prefix: string,
) {
  if (!content.startsWith(prefix)) return;
  try {
    const result = JSON.parse(materialValues(content).slice(prefix.length));
    return isObject(result) ? result : undefined;
  } catch {
    return undefined;
  }
}

function quoteText(value: unknown) {
  if (typeof value !== 'string') return;
  const text = value.replace(/\s+/gu, ' ').trim();
  if (!text || text.length > 300) return;
  // Quote exact recorded words, not a heading, link, diagnosis, or claim.
  return text.replace(/[\\`*_[\]<>#]/gu, '\\$&');
}

function inPeriod(value: unknown, scope: HealthContextScope) {
  if (typeof value !== 'string') return false;
  const time = Date.parse(value);
  return (
    time >= Date.parse(scope.window.fromInclusive) &&
    time < Date.parse(scope.window.toExclusive)
  );
}

/** Keep each sensor series separate. This is its exact newest recorded sample, not a daily total. */
function citedPeriodMeasurements(
  facts: Record<string, unknown>,
  scope: HealthContextScope,
) {
  if (
    !Array.isArray(facts.quantities) ||
    !facts.quantities.length ||
    facts.quantities.length > 5
  )
    return;
  const lines: string[] = [];
  for (const series of facts.quantities) {
    if (
      !isObject(series) ||
      series.semantics !== 'separate_sensor_daily_measurements' ||
      typeof series.concept !== 'string' ||
      !series.concept.trim() ||
      typeof series.unit !== 'string' ||
      !series.unit.trim() ||
      !isObject(series.latest) ||
      typeof series.latest.amount !== 'number' ||
      !Number.isFinite(series.latest.amount) ||
      typeof series.latest.occurredAt !== 'string' ||
      !inPeriod(series.latest.occurredAt, scope)
    )
      return;
    const text = renderBoundMeasurement({
      observationKind: 'measurement',
      concept: series.concept,
      value: {
        kind: 'quantity',
        amount: series.latest.amount,
        unit: series.unit,
      },
    });
    // Unmapped display conventions are not evidence of invalidity. Keep
    // supported lines from the same verified snapshot without interpreting others.
    if (text) lines.push(datedEvidence(text, series.latest.occurredAt, scope));
  }
  return lines.length ? lines.join('\n') : undefined;
}

/** Use only the disclosed projection from the exact current registry alias.
 * Scope readmission stays with the report validator; no source is re-read here. */
function citedPeriodObservation(
  scope: HealthContextScope,
  item: EvidenceItem,
  resolve?: LocalEvidenceIdentityResolver,
  preservePeriodMeasurements = false,
) {
  if (
    !item.content.startsWith('health_context: ') ||
    item.content.length > 12000
  )
    return;
  if (scope.topic === 'medications' && scope.window.doseHistory) {
    const checked = citedDoses(item, resolve).find(
      ({ at }) => typeof at === 'string' && inPeriod(at, scope),
    );
    if (typeof checked?.at !== 'string') return;
    return datedEvidence(
      t('ragConversation.possibilityBoundIntake'),
      checked.at,
      scope,
    );
  }
  if (
    scope.window.doseHistory ||
    (scope.topic !== 'symptoms' &&
      (!preservePeriodMeasurements || scope.topic !== 'measurements'))
  )
    return;
  try {
    const facts: unknown = JSON.parse(
      item.content.slice('health_context: '.length),
    );
    if (!isObject(facts) || facts.topic !== scope.topic) return;
    if (scope.topic === 'measurements')
      return citedPeriodMeasurements(facts, scope);
    if (!isObject(facts.symptoms) || !Array.isArray(facts.symptoms.latest))
      return;
    // The canonical projection is newest-first. Quote up to five of its
    // exact in-window entries; do not infer what omitted entries contain.
    const examples = facts.symptoms.latest.slice(0, 5);
    const quotes = examples.map((entry: unknown) =>
      isObject(entry) && inPeriod(entry.effectiveAt, scope)
        ? quoteText(entry.description)
        : undefined,
    );
    if (!quotes.length || quotes.some(quote => !quote)) return;
    return quotes
      .map(quote =>
        t('ragConversation.possibilityBoundSymptom', { quote: quote! }),
      )
      .join('\n');
  } catch {
    return;
  }
}

export function renderBoundPossibilityObservation(
  { content, ...reference }: EvidenceItem,
  resolve?: LocalEvidenceIdentityResolver,
  preservePeriodMeasurements = false,
) {
  // The typed values prove a time and an amount; the words are for the model.
  const item = { ...reference, content: materialValues(content) };
  if (item.sourceKind !== 'personal_record') return;
  const original = resolve ? resolve(item) : item;
  const locator = original?.locator;
  if (original?.sourceKind !== 'personal_record' || !isObject(locator)) return;
  const period = parseHealthContextScope(locator);
  if (period)
    return citedPeriodObservation(
      period,
      item,
      resolve,
      preservePeriodMeasurements,
    );
  if (
    locator.kind !== 'local_record' ||
    locator.recordId !== original.evidenceId ||
    (locator.recordKind !== 'symptom_entry' &&
      locator.recordKind !== 'dose_event' &&
      locator.recordKind !== 'health_observation' &&
      locator.recordKind !== 'encounter')
  )
    return;
  const prefix = `${locator.recordKind}: `;
  if (!item.content.startsWith(prefix) || item.content.length > 12000) return;
  try {
    // personalEvidence appends a deterministic semantics line to the first
    // serialized record. Only the authoritative data prefix is parsed here.
    const payload = item.content
      .slice(prefix.length)
      .split('\nsourceSemantics: ', 1)[0]!;
    const projected: unknown = JSON.parse(payload);
    if (!isObject(projected)) return;
    if (locator.recordKind === 'symptom_entry') {
      const quote = quoteText(projected.description);
      return quote
        ? t('ragConversation.possibilityBoundSymptom', { quote })
        : undefined;
    }
    if (locator.recordKind === 'encounter') {
      const quote = quoteText(projected.summary);
      return quote
        ? t('ragConversation.possibilityBoundVisitNote', { quote })
        : undefined;
    }
    if (locator.recordKind === 'health_observation')
      return renderBoundMeasurement(projected);
    if (
      projected.eventKind === 'taken' ||
      (projected.eventKind === 'observed' &&
        projected.observationStatus === 'taken')
    )
      return t('ragConversation.possibilityBoundIntake');
  } catch {
    return undefined;
  }
}

/** In the known mixed input case arbitrary narrative is not a citation.
 * Construct every report section before the existing report and ownership checks.
 * Unsupported citation shapes stay withheld instead of silently dropping a citation. */
export function composeMixedMedicationPossibility(
  exactCited: readonly EvidenceItem[],
  resolve?: LocalEvidenceIdentityResolver,
  preservePeriodMeasurements = false,
) {
  if (!exactCited.length || exactCited.length > 5) return;
  const observations = exactCited.map(item =>
    renderBoundPossibilityObservation(
      item,
      resolve,
      preservePeriodMeasurements,
    ),
  );
  if (observations.some(item => !item)) return;
  return {
    observations: observations.join('\n'),
    explanations: t('ragConversation.possibilityBoundNoFinding'),
    evidence: t('ragConversation.possibilityBoundEvidence'),
    unknowns: t('ragConversation.possibilityBoundUnknowns'),
    nextSteps: t('ragConversation.possibilityBoundVisit'),
  };
}
