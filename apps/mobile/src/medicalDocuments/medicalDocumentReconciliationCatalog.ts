import { decodeStoredRecord, type RecordRepository } from '@orot/storage';
import { readableRecordOwner } from '../storage/readableRecordList';

/** Read the full set of catalog originals without decoding unrelated recording payloads. */
export async function readMedicalDocumentReconciliationIds(
  repository: RecordRepository,
): Promise<string[]> {
  const owner = readableRecordOwner(repository);
  // An injected repository may not expose its backing connection.
  if (!owner) {
    return (await repository.list('source_record'))
      .filter(source => source.sourceKind === 'medical_document')
      .map(source => source.id);
  }

  // An identity-matched recording row has no medical document original. SQL
  // takes the first duplicate JSON member whereas JS takes the last, so never
  // exclude or authorize cleanup from an ambiguous identity.
  const { rows } = await owner.execute(
    `SELECT id, payload_json, identity_keys
     FROM (
       SELECT id, payload_json,
         (SELECT count(*) FROM json_each(source_records.payload_json)
          WHERE key IN ('sourceKind', 'id')) AS identity_keys
       FROM source_records
     ) AS owned_sources
     WHERE identity_keys <> 2
        OR id NOT GLOB '????????-????-????-????-????????????'
        OR length(id) <> 36
        OR length(replace(id, '-', '')) <> 32
        OR lower(id) GLOB '*[^0-9a-f-]*'
        OR instr(id, char(0)) <> 0
        OR json_extract(payload_json, '$.sourceKind') IS NOT 'audio_recording'
        OR json_extract(payload_json, '$.id') IS NOT id
     ORDER BY id`,
  );
  const retained: string[] = [];
  for (const row of rows) {
    if (row.identity_keys !== 2) {
      throw new Error(
        'A document reconciliation source identity is ambiguous.',
      );
    }
    const source = decodeStoredRecord('source_record', row.payload_json);
    if (source.id !== row.id) {
      throw new Error('A document reconciliation source identity is invalid.');
    }
    if (source.sourceKind === 'medical_document') retained.push(source.id);
  }
  return retained;
}

/** Request-owned originals include hidden sessions that can still be restored. */
export async function readRetainedConversationDocumentSourceIds() {
  const [
    { openLocalAgentMemoryDatabase },
    { createConversationArtifactStorage },
  ] = await Promise.all([
    import('../storage/secureDatabase'),
    import('../storage/conversationArtifactStorage'),
  ]);
  return createConversationArtifactStorage(
    await openLocalAgentMemoryDatabase(),
  ).retainedRequestSourceIds();
}
