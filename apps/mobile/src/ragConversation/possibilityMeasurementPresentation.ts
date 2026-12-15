import { visibleValue } from '../aiFeatures/integration/evidenceSourceValues';
import { formatDate, t } from '../i18n';
import type { HealthContextScope } from '../healthEvidence/healthContext/scope';
import { isObject } from './taskHistory';

/** Presentation only: a metric and its bound unit and time, never an interpretation. */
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

export function renderBoundMeasurement(projected: Record<string, unknown>) {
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

export function datedEvidence(
  text: string,
  at: string,
  scope: HealthContextScope,
) {
  const time = formatDate(new Date(at), {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: scope.window.timeZone,
  });
  return `${text} (${time})`;
}
