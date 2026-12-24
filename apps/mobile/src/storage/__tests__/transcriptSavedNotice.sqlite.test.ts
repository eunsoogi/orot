import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  recording,
  segment,
} from '../../aiFeatures/integration/testSupport/dailyReportTranscriptFixture';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import {
  subscribeRecentSourceSaved,
  subscribeTranscriptSaved,
} from '../recentSourceEvents';
import { bindTranscriptCorrectionVisibility } from '../transcriptCorrectionVisibility';

test('a transcript announces its save only after it is stored', () =>
  withMigratedDatabase(async connection => {
    const database = guardedNativeDatabase(connection.database);
    const records = bindTranscriptCorrectionVisibility(
      createRecordRepository(database),
      database,
    );
    const saved = jest.fn();
    const stop = subscribeTranscriptSaved(saved);
    // Lists of sources, such as the document catalog, must not reload for it.
    const listed = jest.fn();
    const stopListed = subscribeRecentSourceSaved(listed);
    try {
      const source = recording('synthetic-recording', '2035-01-01T01:00:00Z');
      // Without its recording the transcript is refused and nothing is said.
      await expect(
        records.transcripts.append([segment(source)]),
      ).rejects.toThrow();
      expect(saved).not.toHaveBeenCalled();
      await records.put('source_record', source);
      await records.transcripts.append([segment(source)]);
      expect(saved).toHaveBeenCalledTimes(1);
      expect(
        await records.transcripts.listForRecording(source.id),
      ).toHaveLength(1);
      expect(listed).not.toHaveBeenCalled();
    } finally {
      stop();
      stopListed();
    }
  }));
