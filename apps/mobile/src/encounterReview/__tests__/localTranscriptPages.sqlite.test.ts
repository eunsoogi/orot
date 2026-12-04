import { createRecordRepository } from '@orot/storage';
import type { SqlDatabase } from '@orot/storage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { sqliteReviewFixture, sourceId } from '../__fixtures__/sqliteReview';
import { openLocalTranscriptPages } from '../localTranscriptPages';

const fixture = sqliteReviewFixture();
const recordingId = sourceId + ':long';

async function seed(count: number) {
  const repo = fixture.repository();
  const source = await repo.get('source_record', sourceId);
  const [segment] = await repo.transcripts.listForRecording(sourceId);
  if (!source || !segment) throw new Error('Missing synthetic transcript.');
  const recordingDurationMs = count * 100;
  await repo.put('source_record', {
    ...source,
    id: recordingId,
    recordingDurationMs,
  });
  const segments = Array.from({ length: count }, (_, index) => {
    const transcriptId = recordingId + ':segment:' + index;
    return {
      ...segment,
      id: transcriptId + ':r1',
      transcriptId,
      recordingSourceId: recordingId,
      recordingDurationMs,
      provenance: { ...segment.provenance, sourceRecordIds: [recordingId] },
      segmentOrdinal: index,
      text: 'synthetic segment ' + index,
      audioRange: { startMs: index * 100, endMs: (index + 1) * 100 },
    };
  });
  await repo.transcripts.append(segments);
  return segments;
}

function open(
  database = guardedNativeDatabase(fixture.database()),
  ownerCurrent = () => true,
  signal = new AbortController().signal,
) {
  return openLocalTranscriptPages({
    database,
    sourceId: recordingId,
    signal,
    ownerCurrent,
  });
}

test.each([8, 9, 65, 145])(
  'reads all %s current segments in ordered bounded pages without mixing recordings',
  async count => {
    const segments = await seed(count);
    const last = segments[count - 1]!;
    const corrected = await fixture
      .repository()
      .transcripts.correct(
        last.id,
        'synthetic corrected ending',
        last.recordedAt,
      );
    const pages = await open();
    const found: Array<(typeof segments)[number]> = [];
    let page;
    do {
      page = await pages.next();
      expect(page).not.toBeNull();
      expect(page!.segments.length).toBeLessThanOrEqual(16);
      found.push(...page!.segments);
    } while (!page!.done);
    expect(await pages.next()).toBeNull();
    expect(found).toEqual([...segments.slice(0, -1), corrected]);
    expect(await fixture.rows()).toHaveLength(0);
    pages.dispose();
  },
);

test.each(['correct', 'delete'] as const)(
  'retirement after a second-connection %s is sticky before proceeding past the prefix',
  async action => {
    const segments = await seed(65);
    const pages = await open();
    expect((await pages.next())?.segments).toHaveLength(16);
    const second = fixture.openSecondConnection();
    try {
      if (action === 'delete') {
        await second.database.execute(
          'DELETE FROM source_records WHERE id = ?',
          [recordingId],
        );
      } else {
        const last = segments[segments.length - 1]!;
        await createRecordRepository(second.database).transcripts.correct(
          last.id,
          'synthetic edited ending',
          last.recordedAt,
        );
      }
      await expect(pages.next()).rejects.toThrow('no longer admissible');
      expect(await pages.confirm()).toBe(false);
    } finally {
      second.close();
      pages.dispose();
    }
  },
);

test('a held SQLite page completes across a lock notification', async () => {
  await seed(65);
  const raw = fixture.database();
  const original = raw.execute.bind(raw);
  let release = () => {};
  const hold = new Promise<void>(resolve => (release = resolve));
  let reached = () => {};
  const queued = new Promise<void>(resolve => (reached = resolve));
  const execute: SqlDatabase['execute'] = async (sql, binds) => {
    if (sql.includes('transcript_segments AS candidate')) {
      reached();
      await hold;
    }
    return original(sql, binds);
  };
  const database = guardedNativeDatabase({
    execute,
    transaction: raw.transaction.bind(raw),
  });
  const pages = await open(database);
  const pending = pages.next();
  await queued;
  // Lock/unlock is not an app-side retirement; only the real read decides.
  release();
  expect((await pending)?.segments[0]?.segmentOrdinal).toBe(0);
  pages.dispose();
});

test('owner replacement and Stop never return another page', async () => {
  await seed(65);

  let selected = true;
  const database = guardedNativeDatabase(fixture.database());
  const prior = await open(database, () => selected);
  expect((await prior.next())?.segments).toHaveLength(16);
  selected = false;
  expect(await prior.confirm()).toBe(false);
  selected = true;
  await expect(prior.next()).rejects.toThrow('no longer admissible');

  const stop = new AbortController();
  const current = await open(database, () => selected, stop.signal);
  stop.abort();
  await expect(current.next()).rejects.toThrow('no longer admissible');
});

test('retires an issued page before a same-connection mutation reaches SQLite', async () => {
  await seed(9);
  const raw = fixture.database();
  const mutation =
    'UPDATE source_records SET payload_json = payload_json WHERE id = ?';
  let abortedAtDispatch: boolean | undefined;
  let readerSignal: AbortSignal | undefined;
  const database = guardedNativeDatabase({
    ...raw,
    execute(sql, binds) {
      if (sql === mutation) abortedAtDispatch = readerSignal?.aborted;
      return raw.execute(sql, binds);
    },
  });
  const reader = await open(database);
  readerSignal = reader.signal;
  try {
    const page = await reader.next();
    expect(page?.segments[0]?.recordingSourceId).toBe(recordingId);
    await database.execute('SELECT 1', []);
    expect(reader.signal.aborted).toBe(false);

    // Even an unchanged row must retire the issued page before dispatch,
    // not just at the consumer's next epoch check.
    await database.execute(mutation, [recordingId]);
    expect(abortedAtDispatch).toBe(true);
    expect(await reader.confirm()).toBe(false);
    await expect(reader.next()).rejects.toThrow('no longer admissible');

    const fresh = await open(database);
    try {
      expect(await fresh.next()).toEqual(page);
    } finally {
      fresh.dispose();
    }
  } finally {
    reader.dispose();
  }
});
