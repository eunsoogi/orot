// Daily Summary coverage for recording transcripts: how many segments of a
// busy day are sent, when the screen says that only the first part was used,
// and which notices a day without any usable transcript shows. Deterministic
// fake model. Synthetic data only.
import type { SqlExecutor } from '@orot/storage';
import { readDailyReportTranscripts } from '../../../healthEvidence/healthContext/dailyReportTranscripts';
import { createDailyReportCalendarWindow } from '../../../healthEvidence/healthContext/dailyReportWindow';
import { dailyReportCoverageMeaning } from '../dailyReportCoverageMeaning';
import {
  recording,
  segment,
  withDatabase,
} from '../testSupport/dailyReportTranscriptFixture';

/** One recording per minute from 02:00, each with one transcript segment. */
async function recordedDay(
  repository: Parameters<Parameters<typeof withDatabase>[0]>[0]['repository'],
  count: number,
) {
  for (let minute = 0; minute < count; minute++) {
    const at = new Date(Date.UTC(2035, 0, 1, 2, minute)).toISOString();
    const source = recording(`synthetic-recording-${minute}`, at);
    await repository.put('source_record', source);
    await repository.transcripts.append([
      segment(source, `합성 전사 문장 ${minute}번`),
    ]);
  }
}

test('a day of exactly 24 transcript segments sends all of them', () =>
  withDatabase(async ({ repository, run }) => {
    await recordedDay(repository, 24);
    const { input, coverage } = await run();
    expect(input).toContain('합성 전사 문장 23번');
    expect(coverage).toEqual({
      source: 'recording_transcript',
      status: 'available',
      limitationCodes: [],
    });
  }));

test('a 25th transcript segment is left out and the screen says only the first part was used', () =>
  withDatabase(async ({ repository, run }) => {
    await recordedDay(repository, 25);
    const { input, coverage } = await run();
    // The first 24 segments, in spoken order, reach the model.
    expect(input).toContain('합성 전사 문장 0번');
    expect(input).toContain('합성 전사 문장 23번');
    expect(input).not.toContain('합성 전사 문장 24번');
    expect(coverage).toEqual({
      source: 'recording_transcript',
      status: 'partial',
      limitationCodes: ['transcript_segments_omitted'],
    });
    expect(dailyReportCoverageMeaning(coverage!)).toBe('partial');
  }));

test('a day whose recordings have no transcript is marked as not included', () =>
  withDatabase(async ({ repository, run }) => {
    await repository.put(
      'source_record',
      recording('synthetic-untranscribed', '2035-01-01T02:00:00.000Z'),
    );
    const { coverage } = await run();
    expect(coverage).toEqual({
      source: 'recording_transcript',
      status: 'partial',
      limitationCodes: [
        'recording_transcript_unavailable',
        'transcript_segments_none_included',
      ],
    });
    expect(dailyReportCoverageMeaning(coverage!)).toBe('not_included');
  }));

test('an unreadable transcript segment gets its own notice', () =>
  withDatabase(async ({ connection, repository }) => {
    await recordedDay(repository, 2);
    const calendar = createDailyReportCalendarWindow({
      localDate: '2035-01-01',
      timeZone: 'UTC',
      requestedAt: '2035-01-01T12:00:00.000Z',
    });
    if (calendar.status !== 'ready') throw new Error('No calendar window.');
    // Stored rows are valid JSON text, so a payload that cannot be read is
    // simulated on the way out of the database.
    const tx: SqlExecutor = {
      execute: async (sql, parameters) => {
        const result = await connection.database.execute(sql, parameters);
        return {
          ...result,
          rows: result.rows.map(row =>
            String(row.id).startsWith('synthetic-recording-1:')
              ? { ...row, payload_json: null }
              : row,
          ),
        };
      },
    };
    const { values, coverage } = await readDailyReportTranscripts(
      tx,
      calendar.context,
      {},
    );
    expect(values.map(value => value.record.id)).toEqual([
      'synthetic-recording-0:segment:0:r1',
    ]);
    expect(coverage).toEqual({
      source: 'recording_transcript',
      status: 'partial',
      limitationCodes: ['transcript_segment_unreadable'],
    });
    expect(dailyReportCoverageMeaning(coverage!)).toBe('partial');
  }));
