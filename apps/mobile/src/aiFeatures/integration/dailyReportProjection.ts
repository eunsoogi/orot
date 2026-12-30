import { readableHealthMaterial } from './readableHealthMaterial';
import type { LocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceQueries';
import type { ProviderObservationSummary } from './providerObservationProjection';
import type { SensorFactSummary } from './dailyReportSensorFacts';
import { LocalEvidenceIdentifiers } from './evidenceIdentifiers';

/** Provider-facing text uses ephemeral aliases even for IDs embedded in free text. */
export async function dailyReportProviderFacts(
  ...args: Parameters<typeof dailyReportProviderProjection>
) {
  return (await dailyReportProviderProjection(...args)).map(({ text }) => ({
    text,
  }));
}

/** Track whether the existing redaction matched any identifier. An identifier
 * could equal its alias, so equality alone does not establish this proof. */
export async function dailyReportProviderProjection(
  data: Pick<LocalEvidenceData, 'findIdentifiers'>,
  values: readonly LocalHealthEvidenceRecord[],
  facts: readonly ({ modelText: string } & SensorFactSummary)[],
  signal: AbortSignal,
  identifierPlaceholder?: string,
  proveProjection = false,
) {
  const identifiers = new LocalEvidenceIdentifiers();
  for (const value of values) {
    identifiers.register(value.record.id);
    for (const id of value.record.provenance.sourceRecordIds)
      identifiers.register(id);
    const sourceId = value.record.provenance.source?.sourceIdentifier;
    if (sourceId) identifiers.register(sourceId);
  }
  for (const id of await data.findIdentifiers(
    facts
      .map(fact =>
        fact.sensorSummary
          ? [fact.sensorSummary.concept, fact.sensorSummary.unit ?? ''].join(
              ' ',
            )
          : fact.modelText,
      )
      .join('\n'),
    signal,
  ))
    identifiers.register(id);
  if (signal.aborted) throw new Error('Daily report projection cancelled.');
  return facts.map(fact => {
    let verbatim = proveProjection;
    const noteMatch = proveProjection
      ? () => {
          verbatim = false;
        }
      : undefined;
    // Numeric statistics and timestamps are typed data, not free text to scan for record IDs.
    // Redacting their JSON serialization could turn a value equal to an identifier into an alias.
    if (fact.sensorSummary) {
      const raw = fact.sensorSummary;
      const concept = identifiers.redact(
        raw.concept,
        identifierPlaceholder,
        noteMatch,
      );
      const unit =
        raw.unit === null
          ? null
          : identifiers.redact(raw.unit, identifierPlaceholder, noteMatch);
      return {
        text: compactSensorSummary({ ...raw, concept, unit }, fact.timeZone),
        verbatim,
      };
    }
    const text = identifiers.redact(
      fact.modelText,
      identifierPlaceholder,
      noteMatch,
    );
    return { text, verbatim };
  });
}

const implicitSensorLimits = new Set([
  'retrieved_subset_not_complete_history',
  'descriptive_statistics_not_diagnosis',
  'sensor_sources_not_merged',
  'missing_samples_are_unknown_not_zero',
]);

/** Stable Daily-only wire. The shared prompt specifies the constant meanings;
 * specific limitations, values, scope, label and all local citations survive. */
function compactSensorSummary(
  summary: ProviderObservationSummary,
  timeZone: string,
): string {
  const { concept, unit, sourceLabel, sampleCount, period, statistics, sleep } =
    summary;
  const limitations = summary.limitations.filter(
    value => !implicitSensorLimits.has(value),
  );
  const equal =
    statistics &&
    statistics.minimum === statistics.maximum &&
    statistics.minimum === statistics.mean;
  const facts = {
    kind: summary.kind,
    concept,
    unit,
    sourceLabel,
    sampleCount,
    period:
      period.fromInclusive === period.toInclusive
        ? { fromInclusive: period.fromInclusive }
        : period,
    ...(equal
      ? { value: statistics.minimum }
      : statistics
        ? { statistics }
        : {}),
    ...(sleep ? { sleep } : {}),
    ...(limitations.length ? { limitations } : {}),
  };
  return JSON.stringify(readableHealthMaterial(facts, timeZone));
}
