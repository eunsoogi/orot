import type { EvidenceItem } from '@orot/agent-runtime';
import type { LocalEvidenceIdentityResolver } from '../aiFeatures/integration/deletionAwareEvidence';
import { visibleValue } from '../aiFeatures/integration/evidenceSourceValues';
import { formatDate, t } from '../i18n';
import {
  parseHealthContextScope,
  type HealthContextScope,
} from '../healthEvidence/healthContext/scope';
import { citedDoses } from './possibilityIntakeEvidence';
import { isObject } from './taskHistory';

const readableUnits = new Set([
  'count/min',
  'count',
  'mmHg',
  'degC',
  '°C',
  'kg',
  'mg/dL',
  'mmol/L',
  '%',
  'min',
  's',
]);

function quoteText(value: unknown) {
  if (typeof value !== 'string') return;
  const text = value.replace(/\s+/gu, ' ').trim();
  if (!text || text.length > 300) return;
  // Quote exact recorded words, not a heading, link, diagnosis, or claim.
  return text.replace(/[\\`*_[\]<>#]/gu, '\\$&');
}

function measurement(projected: Record<string, unknown>) {
  if (
    projected.observationKind !== 'measurement' ||
    typeof projected.concept !== 'string' ||
    !isObject(projected.value) ||
    projected.value.kind !== 'quantity'
  )
    return;
  const { amount, unit } = projected.value;
  const label = visibleValue(projected.concept, 'concept');
  if (
    !label ||
    label === projected.concept ||
    typeof amount !== 'number' ||
    !Number.isFinite(amount) ||
    typeof unit !== 'string' ||
    !readableUnits.has(unit)
  )
    return;
  return t('ragConversation.possibilityBoundMeasurement', {
    label,
    amount,
    unit,
  });
}

function inPeriod(value: unknown, scope: HealthContextScope) {
  if (typeof value !== 'string') return false;
  const time = Date.parse(value);
  return (
    time >= Date.parse(scope.window.fromInclusive) &&
    time < Date.parse(scope.window.toExclusive)
  );
}

/** Use only the disclosed projection from the exact current registry alias.
 * Scope readmission stays with the report validator; no source is re-read here. */
function citedPeriodObservation(
  scope: HealthContextScope,
  item: EvidenceItem,
  resolve?: LocalEvidenceIdentityResolver,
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
    const recorded = formatDate(new Date(checked.at), {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: scope.window.timeZone,
    });
    return t('ragConversation.possibilityBoundIntake') + ' (' + recorded + ')';
  }
  if (scope.topic !== 'symptoms' || scope.window.doseHistory) return;
  try {
    const facts: unknown = JSON.parse(
      item.content.slice('health_context: '.length),
    );
    if (
      !isObject(facts) ||
      facts.topic !== 'symptoms' ||
      !isObject(facts.symptoms) ||
      !Array.isArray(facts.symptoms.latest)
    )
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

function citedObservation(
  item: EvidenceItem,
  resolve?: LocalEvidenceIdentityResolver,
) {
  if (item.sourceKind !== 'personal_record') return;
  const original = resolve ? resolve(item) : item;
  const locator = original?.locator;
  if (original?.sourceKind !== 'personal_record' || !isObject(locator)) return;
  const period = parseHealthContextScope(locator);
  if (period) return citedPeriodObservation(period, item, resolve);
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
      return measurement(projected);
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
) {
  if (!exactCited.length || exactCited.length > 5) return;
  const observations = exactCited.map(item => citedObservation(item, resolve));
  if (observations.some(item => !item)) return;
  return {
    observations: observations.join('\n'),
    explanations: t('ragConversation.possibilityBoundNoFinding'),
    evidence: t('ragConversation.possibilityBoundEvidence'),
    unknowns: t('ragConversation.possibilityBoundUnknowns'),
    nextSteps: t('ragConversation.possibilityBoundVisit'),
  };
}
