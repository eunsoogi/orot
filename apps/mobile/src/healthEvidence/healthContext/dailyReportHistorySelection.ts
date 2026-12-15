import type { LocalHealthEvidenceRecord } from '../localEvidenceQueries';

/** Bound relevant candidates before LIMIT. JSON parameters are data, never SQL.
 * Compare every current source-schema field independent of JSON property order;
 * the existing exact full provenance comparison also remains after decoding. */
export function baselineCandidateFilter(
  today: readonly LocalHealthEvidenceRecord[],
) {
  const candidates = today.flatMap(item => {
    if (
      item.kind !== 'health_observation' ||
      item.record.value.kind !== 'quantity'
    )
      return [];
    return [
      {
        concept: item.record.concept,
        unit: item.record.value.unit,
        origin: item.record.provenance.origin,
        source: item.record.provenance.source ?? null,
      },
    ];
  });
  const sourceFields = [
    'system',
    'sourceIdentifier',
    'sourceName',
    'sourceVersion',
    'productType',
    'device.manufacturer',
    'device.model',
    'device.hardwareVersion',
    'device.softwareVersion',
  ];
  const identity = [
    { name: 'concept', requested: '$.concept', stored: '$.concept', op: '=' },
    { name: 'unit', requested: '$.unit', stored: '$.value.unit', op: '=' },
    {
      name: 'origin',
      requested: '$.origin',
      stored: '$.provenance.origin',
      op: '=',
    },
    ...sourceFields.map((field, index) => ({
      name: `source_${index}`,
      requested: `$.source.${field}`,
      stored: `$.provenance.source.${field}`,
      op: 'IS',
    })),
  ];
  // Bind each identical requested cohort once, not one copy per reading.
  const unique = [
    ...new Set(candidates.map(candidate => JSON.stringify(candidate))),
  ];
  const parameter = '[' + unique.join(',') + ']';
  const requestedDevice = (value: string) =>
    `coalesce(json_type(${value}, '$.source.device'), 'null')`;
  const storedDevice =
    "coalesce(json_type(r.payload_json, '$.provenance.source.device'), 'null')";
  const compare = (read: (name: string, path: string) => string) =>
    identity
      .map(
        ({ name, requested, stored, op }) =>
          `${read(name, requested)} ${op} json_extract(r.payload_json, '${stored}')`,
      )
      .join(' AND ');
  if (unique.length <= 2) {
    // The small case avoids arranging a temporary lookup for one or two rows.
    return {
      sql: `EXISTS (SELECT 1 FROM json_each(?) candidate WHERE
        ${compare((_name, path) => `json_extract(candidate.value, '${path}')`)}
        AND ${requestedDevice('candidate.value')} = ${storedDevice})`,
      parameter,
    };
  }
  const columns = identity
    .map(
      ({ name, requested }) => `json_extract(value, '${requested}') AS ${name}`,
    )
    .join(', ');
  return {
    // Only requested identity scalars are materialized, once per statement.
    // No historical payload or extra source crosses the native bridge.
    sql: `EXISTS (
      WITH requested AS MATERIALIZED (
        SELECT DISTINCT ${columns}, ${requestedDevice('value')} AS device_type
        FROM json_each(?)
      )
      SELECT 1 FROM requested candidate
      WHERE ${compare(name => `candidate.${name}`)}
        AND candidate.device_type = ${storedDevice}
    )`,
    parameter,
  };
}

/** Observed events use definition identity; taken/administered/missed use assertion
 * identity. Never match medication display names or infer prescription adherence. */
export const doseHistorySqlKey = `CASE WHEN json_extract(r.payload_json, '$.eventKind') = 'observed'
  THEN 'definition:' || json_extract(r.payload_json, '$.medicationDefinitionId')
  ELSE 'assertion:' || json_extract(r.payload_json, '$.medicationAssertionId') END`;

/** Diversity selection is intentionally bounded, not a representative clinical sample. */
export function baselineCandidateOrder(at: string) {
  return `row_number() OVER (PARTITION BY json_extract(r.payload_json, '$.concept'),
    json_extract(r.payload_json, '$.value.unit'), json_extract(r.payload_json, '$.provenance.origin'),
    json_extract(r.payload_json, '$.provenance.source') ORDER BY ${at} DESC, r.id),
    ${at} DESC, r.id`;
}
