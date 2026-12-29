import {
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import {
  EMPTY_MEASUREMENTS_TOPIC,
  MEASUREMENT_TOPIC_PREFIX,
  normalizedMeasurementConceptSql,
} from './measurementPeriodTopic';

/** What each saved memory was built on, also through a visit question. A record
 * without a known kind has the kind ''. */
export const savedMemorySources = 'saved_memory_sources';
/** Memories whose source was edited, deleted or closed. A row here is never
 * taken back, so undoing the change does not bring the memory back to AI. */
export const savedMemoryChanges = 'saved_memory_changes';
/** The health periods that a memory cites, for setupPeriodRecordMarks. */
export const savedMemoryPeriods = 'saved_memory_periods';

const provenance = '$.meta.provenance';
const generated = 'generated-artifact:';

/** The stored memories in the shape that the queries below read. The check for
 * valid JSON leaves an unreadable row to the reader that reports it. */
const memories = (from: string, id: string, json: string) =>
  `(SELECT ${id} AS id, CASE WHEN json_valid(${json}) THEN ${json} ELSE '{}' END AS record ${from})`;
export const storedMemories = memories(
  'FROM agent_memory_records',
  'id',
  'record_json',
);
const writtenMemory = memories('', 'NEW.id', 'NEW.record_json');

const sourceIds = (from: string) =>
  `${from} m, json_each(m.record, '${provenance}.sourceIds') s`;
const questions = (from: string) =>
  `${sourceIds(from)} JOIN visit_questions q ON q.id = s.value`;
const pairs = (from: string, path: string) =>
  `SELECT json_extract(c.value, '$.id'), json_extract(c.value, '$.kind'), m.id
    FROM ${questions(from)}, json_each(q.payload_json, '${path}') c`;

/** SQL condition on a link `s`: the memory itself names this ID, not only a
 * question that it was saved from. The memory store refuses such an ID once it is
 * marked as removed, whatever its kind. */
export const namedByMemory = (id: string) =>
  `EXISTS (SELECT 1 FROM ${storedMemories} m, json_each(m.record, '${provenance}.sourceIds') named
      WHERE m.id = s.memory_id AND named.value = ${id})`;

/** Trigger or setup statement: store the links of these memories. A visit
 * question names more than the memory does: excerpts, meals, photos, earlier AI
 * results and cited memories. */
const saveLinks = (from: string) =>
  `INSERT INTO ${savedMemorySources} (record_id, record_kind, memory_id)
    SELECT * FROM (
    SELECT json_extract(r.value, '$.id') AS record_id, json_extract(r.value, '$.kind') AS record_kind, m.id AS memory_id
      FROM ${from} m, json_each(m.record, '${provenance}.sourceReferences') r WHERE r.type = 'object'
    UNION SELECT s.value, CASE WHEN s.value GLOB 'health-period-version-*' THEN 'health_period' ELSE '' END, m.id
      FROM ${sourceIds(from)} WHERE s.type = 'text' AND s.value NOT GLOB '${generated}*'
        AND NOT EXISTS (SELECT 1 FROM json_each(m.record, '${provenance}.sourceReferences') r
          WHERE r.type = 'object' AND json_extract(r.value, '$.id') = s.value)
    UNION SELECT substr(s.value, ${generated.length + 1} + instr(substr(s.value, ${generated.length + 1}), ':')),
        substr(s.value, ${generated.length + 1}, instr(substr(s.value, ${generated.length + 1}), ':') - 1), m.id
      FROM ${sourceIds(from)} WHERE s.type = 'text' AND s.value GLOB '${generated}*:*'
    UNION SELECT c.value, 'evidence_span', m.id FROM ${questions(from)}, json_each(q.payload_json, '$.evidenceSpanIds') c
    UNION SELECT c.value, 'reviewed_memory', m.id FROM ${questions(from)}, json_each(q.payload_json, '$.citedMemoryIds') c
    UNION ${pairs(from, '$.conversationSources')}
    UNION ${pairs(from, '$.generatedArtifactSources')}
    UNION SELECT CASE json_extract(c.value, '$.sourceKind') WHEN 'reviewed_memory'
        THEN json_extract(c.value, '$.sourceId') ELSE json_extract(c.value, '$.evidenceId') END,
        CASE json_extract(c.value, '$.sourceKind') WHEN 'reviewed_memory' THEN 'reviewed_memory' ELSE '' END, m.id
      FROM ${questions(from)}, json_each(q.payload_json, '$.generation.sources') c
      WHERE json_extract(c.value, '$.sourceKind') IN ('reviewed_memory', 'personal_record')
    ) WHERE typeof(record_id) = 'text' AND record_id <> '' AND typeof(record_kind) = 'text'
    ON CONFLICT (record_id, record_kind, memory_id) DO NOTHING;`;

/** Two citations of one window count as read up to the later cutoff. Without a
 * cutoff the time of the save decides, as for the other saved results. */
const savePeriods = (from: string) => {
  // The key of a missing time is not NULL but the earliest one.
  const key = (field: string) => {
    const time = `json_extract(c.value, '$.scope.window.${field}')`;
    return `CASE WHEN ${time} IS NOT NULL THEN ${localQueryTimestampKeyExpression(time)} END`;
  };
  return `INSERT INTO ${savedMemoryPeriods} (memory_id, topic, from_key, to_key, data_available_through_key)
    SELECT id, topic, from_key, to_key, CASE WHEN count(*) = count(through_key) THEN max(through_key) END FROM (
      SELECT m.id,
        CASE
          WHEN json_extract(c.value, '$.scope.topic') <> 'measurements' THEN json_extract(c.value, '$.scope.topic')
          WHEN json_type(c.value, '$.measurementKinds') IS NOT 'array' THEN 'measurements'
          WHEN json_array_length(c.value, '$.measurementKinds') = 0 THEN '${EMPTY_MEASUREMENTS_TOPIC}'
          ELSE NULL END AS topic,
        ${key('fromInclusive')} AS from_key,
        ${key('toExclusive')} AS to_key, ${key('dataAvailableThrough')} AS through_key
      FROM ${questions(from)}, json_each(q.payload_json, '$.healthContextSources') c
      UNION ALL
      SELECT m.id,
        '${MEASUREMENT_TOPIC_PREFIX}' || (${normalizedMeasurementConceptSql('k.value')}) AS topic,
        ${key('fromInclusive')} AS from_key,
        ${key('toExclusive')} AS to_key, ${key('dataAvailableThrough')} AS through_key
      FROM ${questions(from)}, json_each(q.payload_json, '$.healthContextSources') c,
        json_each(c.value, '$.measurementKinds') k
      WHERE json_extract(c.value, '$.scope.topic') = 'measurements'
        AND json_type(c.value, '$.measurementKinds') = 'array'
        AND typeof(k.value) = 'text' AND length(trim(k.value)) > 0)
    WHERE topic IS NOT NULL AND from_key IS NOT NULL AND to_key IS NOT NULL
    GROUP BY id, topic, from_key, to_key
    ON CONFLICT (memory_id, topic, from_key, to_key) DO NOTHING;`;
};

const dropLinks = (id: string) =>
  `DELETE FROM ${savedMemorySources} WHERE memory_id = ${id};
    DELETE FROM ${savedMemoryPeriods} WHERE memory_id = ${id};`;

/** Separate, because the saved results that cite a memory watch this table. */
export async function createSavedMemoryChanges(tx: SqlExecutor) {
  await tx.execute(
    `CREATE TABLE IF NOT EXISTS ${savedMemoryChanges} (memory_id TEXT PRIMARY KEY NOT NULL) WITHOUT ROWID`,
  );
}

export async function createSavedMemorySourceTables(tx: SqlExecutor) {
  await tx.execute(`CREATE TABLE IF NOT EXISTS ${savedMemorySources} (
    record_id TEXT NOT NULL, record_kind TEXT NOT NULL, memory_id TEXT NOT NULL,
    PRIMARY KEY (record_id, record_kind, memory_id)) WITHOUT ROWID`);
  await tx.execute(
    `CREATE INDEX IF NOT EXISTS saved_memory_sources_memory ON ${savedMemorySources} (memory_id)`,
  );
  await createSavedMemoryChanges(tx);
  await tx.execute(`CREATE TABLE IF NOT EXISTS ${savedMemoryPeriods} (
    memory_id TEXT NOT NULL, topic TEXT NOT NULL, from_key TEXT NOT NULL, to_key TEXT NOT NULL,
    data_available_through_key TEXT, PRIMARY KEY (memory_id, topic, from_key, to_key)) WITHOUT ROWID`);
  await tx.execute(
    `CREATE INDEX IF NOT EXISTS saved_memory_periods_scope ON ${savedMemoryPeriods} (topic, from_key, to_key)`,
  );
}

/** Fill the links of memories that an earlier build saved, as far as their rows
 * and those of their questions hold them. */
export async function saveLinksOfStoredMemories(tx: SqlExecutor) {
  for (const save of [saveLinks, savePeriods])
    await tx.execute(save(storedMemories).replace(/;$/u, ''));
}

const linksChanged = ['sourceIds', 'sourceReferences']
  .map(
    field =>
      `json_extract(OLD.record_json, '${provenance}.${field}') IS NOT json_extract(NEW.record_json, '${provenance}.${field}')`,
  )
  .join(' OR ');

/** The last trigger below. It is there once an upgrade was completed. */
export const savedMemoryLinksReady = 'saved_memory_links_saved';

/** Keep the links of each memory with its row, in the same write. */
export const savedMemoryLinkTriggers = [
  `CREATE TRIGGER saved_memory_links_replaced AFTER UPDATE OF record_json ON agent_memory_records
    WHEN CASE WHEN json_valid(OLD.record_json) AND json_valid(NEW.record_json) THEN ${linksChanged} ELSE 0 END BEGIN
    ${dropLinks('OLD.id')}
    ${saveLinks(writtenMemory)}
    ${savePeriods(writtenMemory)} END`,
  `CREATE TRIGGER saved_memory_links_removed AFTER DELETE ON agent_memory_records BEGIN
    ${dropLinks('OLD.id')}
    DELETE FROM ${savedMemoryChanges} WHERE memory_id = OLD.id; END`,
  `CREATE TRIGGER ${savedMemoryLinksReady} AFTER INSERT ON agent_memory_records BEGIN
    ${saveLinks(writtenMemory)}
    ${savePeriods(writtenMemory)} END`,
];
