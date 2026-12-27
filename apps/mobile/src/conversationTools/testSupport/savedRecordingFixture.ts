import { bindRecordingToVisit, createRecordRepository } from '@orot/storage';
import type { SqlDatabase } from '@orot/storage';
import { createLocalQueryProbeFixtures } from '../../../e2e/localRecordQueryProbeFixtures';
import {
  chosen,
  other,
  withRecordings,
} from '../../aiFeatures/integration/testSupport/selectedRecordingSqliteFixture';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';

export { chosen, other };
/** Transcript text of each synthetic recording. */
export const transcripts = {
  [chosen]: 'Synthetic transcript selected revision',
  [other]: 'Synthetic transcript foreign',
} as const;
/** Local wall times, so the tests hold in every device time zone. */
export const chosenTime = '2026-12-21T09:05:07';
export const otherTime = '2026-12-14T16:30:00';

async function describe(
  database: SqlDatabase,
  id: string,
  title: string | null,
  localTime: string,
) {
  const at = new Date(localTime).toISOString();
  await database.execute(
    `UPDATE source_records SET recorded_at = ?, payload_json =
      json_set(json_remove(payload_json, '$.title'), '$.recordedAt', ?,
        '$.recordingDurationMs', 61000) WHERE id = ?`,
    [at, at, id],
  );
  if (title)
    await database.execute(
      `UPDATE source_records SET payload_json =
        json_set(payload_json, '$.title', ?) WHERE id = ?`,
      [title, id],
    );
}

/** Links a recording to a visit whose words the recording list never shows. */
export async function linkVisit(
  database: SqlDatabase,
  recordingId: string,
  words: { clinicLabel: string; reason: string },
) {
  const id = `${recordingId}-visit`;
  await createRecordRepository(database).put('appointment', {
    ...createLocalQueryProbeFixtures().appointment,
    ...words,
    id,
  });
  await bindRecordingToVisit(database, recordingId, id);
}

export async function removeRecording(database: SqlDatabase, id: string) {
  await database.execute('DELETE FROM source_records WHERE id = ?', [id]);
}

/** Two saved recordings: "무릎 재활 상담" and "정기 검진". */
export function withSavedRecordings(
  run: (data: AiFeatureLocalData, database: SqlDatabase) => Promise<void>,
  options: {
    readonly otherTitle?: string | null;
    readonly withoutTranscript?: boolean;
    /** A voice call sends a result only while it holds a protected read. */
    readonly protectedReads?: boolean;
  } = {},
) {
  return withRecordings(
    async (data, _correct, _storage, database) => {
      await describe(database, chosen, '무릎 재활 상담', chosenTime);
      const { otherTitle = '정기 검진' } = options;
      await describe(database, other, otherTitle, otherTime);
      await run(data, database);
    },
    options.withoutTranscript,
    options.protectedReads,
  );
}
