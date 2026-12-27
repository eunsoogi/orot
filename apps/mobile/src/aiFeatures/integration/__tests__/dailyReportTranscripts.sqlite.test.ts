// Daily Summary input with recording transcripts: which transcript segments of
// the report day reach the model, how a recording without a transcript is
// shown, and how a later transcript correction makes the saved summary stale
// without deleting it. Deterministic fake model; real model wording is not
// verified. Synthetic data only.
import { createDailyReportStorage } from '../../../storage/dailyReportStorage';
import { isDailyReportCoverageWarning } from '../dailyReportCoverageMeaning';
import { limitationLabel } from '../dailyReportCoveragePresentation';
import {
  SPOKEN,
  heartRate,
  recording,
  segment,
  withDatabase,
} from '../testSupport/dailyReportTranscriptFixture';

const CORRECTED = '합성 전사: 저녁 약을 먹고 산책했어요';
const YESTERDAY_TEXT = '합성 전사: 어제 한 말이에요';

test('a transcript spoken today reaches the model with its text', () =>
  withDatabase(async ({ repository, run }) => {
    const source = recording('synthetic-recording', '2035-01-01T02:00:00.000Z');
    await repository.put('source_record', source);
    await repository.transcripts.append([segment(source)]);
    const { result, input, coverage } = await run();
    expect(result.status).toBe('completed');
    expect(input).toContain(SPOKEN);
    expect(input).toContain('녹음 0:01–0:04 구간');
    expect(coverage).toEqual({
      source: 'recording_transcript',
      status: 'available',
      limitationCodes: [],
    });
  }));

test('saved observation uses spoken range words without changing the model input', () =>
  withDatabase(async ({ connection, repository, run }) => {
    const source = recording(
      'synthetic-spoken-range',
      '2035-01-01T02:00:00.000Z',
    );
    await repository.put('source_record', source);
    const original = segment(source);
    await repository.transcripts.append([original]);
    // The explicit source scope selects the parent recording, not a segment revision.
    const { result, input } = await run(undefined, [source.id]);
    expect(result).toMatchObject({ status: 'completed' });
    expect(input).not.toMatch(/count\/min|회\/분/u);
    expect(input).toContain('녹음 0:01–0:04 구간, 화자 미확인');
    expect(input).not.toContain('1초부터 4초까지');
    if (!('context' in result)) throw new Error('Expected a saved summary.');
    const saved = await createDailyReportStorage(connection.database).lookup(
      result.context.identity,
    );
    expect(saved).toMatchObject({ status: 'saved' });
    if (saved.status !== 'saved')
      throw new Error('Saved summary could not be read.');
    const observation = saved.report.observations.find(item =>
      item.text.includes(SPOKEN),
    );
    expect(observation?.text).toContain('녹음 전사 (녹음 1초부터 4초까지)');
    expect(observation?.text).toContain('시각:');
    expect(observation?.sourceReferences).toContainEqual({
      source: 'transcript_segment',
      recordId: original.id,
    });
  }));

test('a recording without a transcript is only shown on screen, never sent', () =>
  withDatabase(async ({ repository, run }) => {
    await repository.put(
      'source_record',
      recording('synthetic-untranscribed', '2035-01-01T02:00:00.000Z'),
    );
    const { result, input, coverage } = await run();
    expect(result.status).toBe('completed');
    expect(coverage).toEqual({
      source: 'recording_transcript',
      status: 'partial',
      limitationCodes: [
        'recording_transcript_unavailable',
        'transcript_segments_none_included',
      ],
    });
    expect(isDailyReportCoverageWarning(coverage!)).toBe(true);
    expect(limitationLabel('recording_transcript_unavailable')).toBe(
      '전사가 없는 녹음은 반영하지 않았어요. 녹음을 전사한 뒤 요약을 다시 만들면 반영돼요.',
    );
    // The model input is unchanged by the screen notice.
    expect(input).not.toContain('recording_transcript');
    expect(input).not.toContain('전사가 없는');
    expect(input).not.toContain('synthetic-recording');
  }));

test('a transcript spoken on another day is left out', () =>
  withDatabase(async ({ repository, run }) => {
    const source = recording('synthetic-yesterday', '2034-12-31T02:00:00.000Z');
    await repository.put('source_record', source);
    await repository.transcripts.append([segment(source, YESTERDAY_TEXT)]);
    const today = recording('synthetic-today', '2035-01-01T02:00:00.000Z');
    await repository.put('source_record', today);
    await repository.transcripts.append([segment(today)]);
    const all = await run();
    expect(all.input).toContain(SPOKEN);
    expect(all.input).not.toContain(YESTERDAY_TEXT);
    expect(all.input).not.toContain('synthetic-yesterday');
  }));

test('a scope of other records leaves transcripts out', () =>
  withDatabase(async ({ repository, run }) => {
    const today = recording('synthetic-today', '2035-01-01T02:00:00.000Z');
    await repository.put('source_record', today);
    await repository.transcripts.append([segment(today)]);
    const scoped = await run({ kind: 'reuse_or_generate' }, [heartRate.id]);
    expect(scoped.input).toContain('72');
    expect(scoped.input).not.toContain(SPOKEN);
    expect(scoped.coverage).toBeUndefined();
  }));

test('a later transcript correction makes the saved summary stale, keeps the data, and regenerates with the correction', () =>
  withDatabase(async ({ connection, repository, run }) => {
    const source = recording('synthetic-recording', '2035-01-01T02:00:00.000Z');
    await repository.put('source_record', source);
    const original = segment(source);
    await repository.transcripts.append([original]);
    const first = await run();
    expect(first.result.status).toBe('completed');
    expect(first.input).toContain(SPOKEN);
    if (!('context' in first.result)) throw new Error('No saved summary.');
    const identity = first.result.context.identity;
    const storage = createDailyReportStorage(connection.database);
    expect((await storage.lookup(identity)).status).toBe('saved');

    await repository.transcripts.correct(
      original.id,
      CORRECTED,
      '2035-01-01T03:00:00.000Z',
    );
    // The saved summary is marked stale; nothing is deleted.
    expect(await storage.lookup(identity)).toEqual(
      expect.objectContaining({
        status: 'stale',
        runId: 'synthetic-run-1',
        sourceStatus: 'stale',
      }),
    );
    const kept = await connection.database.execute(
      'SELECT id FROM symptom_summary_runs WHERE id = ?',
      ['synthetic-run-1'],
    );
    expect(kept.rows).toHaveLength(1);
    expect(
      await repository.transcripts.listForRecording(source.id),
    ).toHaveLength(2);
    // Reuse refuses the stale summary instead of showing it as current.
    expect((await run()).result).toEqual({
      status: 'failed',
      code: 'source_stale',
    });

    const regenerated = await run({
      kind: 'revise',
      expectedRunId: 'synthetic-run-1',
    });
    expect(regenerated.result.status).toBe('completed');
    expect(regenerated.input).toContain(CORRECTED);
    expect(regenerated.input).not.toContain(SPOKEN);
    expect((await storage.lookup(identity)).status).toBe('saved');
  }));
