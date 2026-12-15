import type { HealthContextTopic } from './types';
import type { projectHealthContext } from './projection';

type Projection = ReturnType<typeof projectHealthContext>;
type Quantity = Projection['quantities'][number];
type Medication = Projection['medications'][number];

const MAX_SENSOR_SERIES_PER_CONCEPT = 2;
const MAX_OPTIONAL_MEDICATION_PROFILES = 6;
const MAX_RECENT_SYMPTOMS = 4;

function quantityPriority(left: Quantity, right: Quantity) {
  return (
    Number(right.recordedDays > 0) - Number(left.recordedDays > 0) ||
    (right.latest ? Date.parse(right.latest.occurredAt) : -Infinity) -
      (left.latest ? Date.parse(left.latest.occurredAt) : -Infinity) ||
    right.recordedDays - left.recordedDays ||
    left.sensorSeries - right.sensorSeries
  );
}

function compactQuantities(quantities: Projection['quantities']) {
  // For one series there are no repeated dates. Keep the existing sparse wire.
  if (quantities.length < 2) return { quantities };
  const groups = new Map<string, Quantity[]>();
  for (const item of quantities) {
    const group = groups.get(item.concept) ?? [];
    group.push(item);
    groups.set(item.concept, group);
  }
  const retained = new Set<number>();
  const omittedSensorSeriesByConcept = [...groups].flatMap(
    ([concept, group]) => {
      for (const item of group
        .sort(quantityPriority)
        .slice(0, MAX_SENSOR_SERIES_PER_CONCEPT))
        retained.add(item.sensorSeries);
      return group.length > MAX_SENSOR_SERIES_PER_CONCEPT
        ? [{ concept, count: group.length - MAX_SENSOR_SERIES_PER_CONCEPT }]
        : [];
    },
  );
  const first = quantities[0]?.comparison;
  return {
    // All series use these exact two already-calculated calendar windows.
    ...(first
      ? {
          comparisonDates: {
            previousDates: first.previousDates,
            recentDates: first.recentDates,
          },
        }
      : {}),
    quantities: quantities
      .filter(item => retained.has(item.sensorSeries))
      .map(item => {
        const comparison = { ...item.comparison };
        Reflect.deleteProperty(comparison, 'previousDates');
        Reflect.deleteProperty(comparison, 'recentDates');
        return { ...item, comparison };
      }),
    ...(omittedSensorSeriesByConcept.length
      ? { omittedSensorSeriesByConcept }
      : {}),
  };
}

// Never silence an active schedule, a clinical/user source, or any recorded dose event.
function materialMedication(item: Medication) {
  return (
    item.source !== 'healthkit_registration' ||
    item.scheduleRegistered === true ||
    item.dosageInstruction !== undefined ||
    item.taken + item.skipped + item.otherDoseRecords > 0
  );
}

/** Project only provider-facing report summaries. Local source detail, exact
 * revision proofs and explicit weekly/daily/dose-history drilldown are separate. */
export function compactReportToolFacts(
  topic: HealthContextTopic,
  value: Projection,
) {
  const omittedDetail = value.detailRowsOmitted
    ? { detailRowsOmitted: value.detailRowsOmitted }
    : {};
  if (topic === 'measurements' || topic === 'activity')
    return { ...compactQuantities(value.quantities), ...omittedDetail };
  if (topic === 'medications') {
    let optional = 0;
    const medications = value.medications.filter(
      item =>
        materialMedication(item) ||
        ++optional <= MAX_OPTIONAL_MEDICATION_PROFILES,
    );
    const omittedCatalogOnlyProfiles =
      value.medications.length - medications.length;
    return {
      medications,
      ...(omittedCatalogOnlyProfiles ? { omittedCatalogOnlyProfiles } : {}),
    };
  }
  if (topic === 'symptoms') {
    const { latest, ...totals } = value.symptoms;
    return {
      symptoms: { ...totals, latest: latest.slice(0, MAX_RECENT_SYMPTOMS) },
      ...(latest.length > MAX_RECENT_SYMPTOMS
        ? { omittedRecentSymptomEntries: latest.length - MAX_RECENT_SYMPTOMS }
        : {}),
    };
  }
  return { sleep: value.sleep, ...omittedDetail };
}
