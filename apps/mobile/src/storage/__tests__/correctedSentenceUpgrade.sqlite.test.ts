import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import {
  everyRead,
  pastRecord,
} from '../../agent/visitQuestions/testSupport/reviewMemoryScene';
import {
  saveSecondQuestion,
  withReviewOverResults,
} from '../../agent/visitQuestions/testSupport/reviewOverResults';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import {
  publishCarriedSummary,
  readCarriedSummary,
} from '../carriedSummaryStore';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { storedRows, turnAt } from '../testSupport/closedAnswers';
import {
  correctSentence,
  recordSource,
  saveRecording,
  sentenceSource,
} from '../testSupport/correctedSentences';
import { launch } from '../testSupport/deletedMemoryText';
import {
  resultKinds,
  resultState as state,
  saveResult,
  type SavedResult,
} from '../testSupport/resultsOverSentence';
import { deliver, endCall, said } from '../testSupport/savedVoiceCall';

jest.mock('../../rag/localE5RagService', () => ({
  createLocalE5RagService: jest.fn(),
}));

const ours =
  "(name GLOB '*transcript_corrected*' OR name GLOB 'conversation_source_stale_*' OR name = 'corrected_transcript_results_checked')";
const ourSchema = async (db: SqlDatabase) =>
  (
    await db.execute(
      `SELECT type, name, sql FROM sqlite_master WHERE ${ours} ORDER BY type DESC, name`,
    )
  ).rows;
/** One start of the app on the same file. A write that contains the text given
 * to `failAt` fails, as on a full disk. */
const reopened = async (
  path: string,
  run: (db: SqlDatabase, failAt: (text: string) => void) => Promise<void>,
) => {
  const { database: native, close } = createHealthEvidenceTestDatabase(path);
  let failing: string | undefined;
  const db = guardedNativeDatabase({
    ...native,
    transaction: work =>
      native.transaction(tx =>
        work({
          ...tx,
          async execute(query, bindings) {
            if (failing && query.includes(failing))
              throw new Error('database or disk is full');
            return tx.execute(query, bindings);
          },
        }),
      ),
  });
  try {
    await run(db, text => {
      failing = text;
    });
  } finally {
    close();
  }
};

/** Start the app once, then leave the schema as the previous build did. */
const asBefore = (path: string) =>
  reopened(path, async db => {
    await launch(db);
    const added = await ourSchema(db);
    expect(added.map(({ name }) => name)).toEqual([
      'carried_summary_parent_transcript_corrected',
      'conversation_source_stale_insert',
      'conversation_source_stale_update',
      'conversation_transcript_corrected',
      'research_input_transcript_corrected',
      'summary_parent_transcript_corrected',
      'corrected_transcript_results_checked',
    ]);
    for (const { type, name } of added)
      await db.execute(`DROP ${String(type)} ${String(name)}`);
  });
/** Stored rows that a later state does not have any more, by table. */
function missing(before: string, after: string) {
  const now = JSON.parse(after) as Record<string, unknown[]>;
  const gone: Record<string, unknown[]> = {};
  for (const [table, rows] of Object.entries(
    JSON.parse(before) as Record<string, unknown[]>,
  )) {
    const kept = new Set((now[table] ?? []).map(row => JSON.stringify(row)));
    const lost = rows.filter(row => !kept.has(JSON.stringify(row)));
    if (lost.length) gone[table] = lost;
  }
  return gone;
}

test('the update closes earlier results over a corrected sentence once, and deletes nothing', () =>
  withReviewOverResults(async (s, f, path) => {
    await saveRecording(f);
    const old: SavedResult[] = [];
    const used = await sentenceSource(f);
    for (const kind of resultKinds)
      old.push(await saveResult[kind](f, used, `old-${kind}`));
    // Earlier builds closed the other results over such a record already.
    old.push(await saveResult.answer(f, await recordSource(f), 'old-record'));
    const { kind, id, revision, reference } = old[0]!;
    await saveSecondQuestion(s, {
      generatedArtifactSources: [
        { kind, id, revision, type: reference.locator.type },
      ],
    });
    await publishCarriedSummary(f.db, {
      claims: ['Zaubernuss'],
      sources: [
        { kind: 'turn', id: 'old-answer', revision: '', sessionId: 'selected' },
      ],
      settled: [],
      createdAt: turnAt(4),
    });
    await endCall(f, [await deliver(f, [used])]);
    // An answer that was interrupted, and a step of a tool that read a summary.
    await f.save(
      'uncommitted',
      { sources: [used], citations: [used.reference] },
      false,
    );
    await f.db.execute(
      "INSERT INTO conversation_tool_events VALUES ('selected', 'old-answer', ?, 'run', 'call', '{}')",
      [turnAt(1)],
    );
    await f.db.execute(
      "INSERT INTO conversation_tool_dependencies (artifact_id, session_id, run_id, call_id, record_kind, record_id) VALUES ('step', 'selected', 'run', 'call', 'generated_summary', 'old-summary')",
    );

    await asBefore(path);
    await correctSentence(f);
    // These name the current sentence, another one or nothing of the recording.
    const open = [
      await saveResult.answer(f, await sentenceSource(f, 2), 'new-answer'),
      await saveResult.summary(f, await sentenceSource(f, 2), 'new-summary'),
      await saveResult.answer(f, f.personal, 'other-answer'),
    ];
    for (const saved of old) expect(await state.marked(f, saved)).toBe(false);
    expect(await s.aiReads()).toEqual(everyRead('v0,v2'));
    expect(await said(f)).toEqual(['U1', 'A1', 'U2', 'A2']);
    expect((await readCarriedSummary(f.db))?.claims).toHaveLength(1);
    const before = await storedRows(f.db);

    let once = '';
    await reopened(path, async db => {
      await launch(db);
      for (const saved of old)
        expect([saved.id, await state.marked({ db }, saved)]).toEqual([
          saved.id,
          true,
        ]);
      once = await storedRows(db);
    });
    const { carried_summary, carried_summary_sources, ...gone } = missing(
      before,
      once,
    );
    // Counters that tell the running app that something changed.
    expect(Object.keys(gone).sort()).toEqual([
      'conversation_journal_epoch',
      'recent_catalog_revision_v1',
    ]);
    // Only the short text that a model wrote from a closed answer is emptied.
    expect(carried_summary).toHaveLength(1);
    expect(carried_summary_sources?.length).toBeGreaterThan(0);

    for (const saved of old) {
      expect([saved.id, await state.open(f, saved)]).toEqual([saved.id, false]);
      expect([saved.id, await state.read(f, saved)]).toEqual([saved.id, false]);
      expect(await state.row(f, saved)).toHaveLength(1);
    }
    for (const saved of open) {
      expect([saved.id, await state.marked(f, saved)]).toEqual([
        saved.id,
        false,
      ]);
      expect(await state.open(f, saved)).toBe(true);
    }
    expect(await said(f)).toEqual(['U1', 'A1', 'U2']);
    expect(await s.aiReads()).toEqual(everyRead());
    expect(await s.listed()).toContainEqual(pastRecord('v0,v2'));
    expect(await readCarriedSummary(f.db)).toBeUndefined();

    // A second start changes neither the schema nor a stored row.
    const settled = await storedRows(f.db);
    await reopened(path, async db => {
      const version = await db.execute('PRAGMA schema_version');
      await launch(db);
      expect(await db.execute('PRAGMA schema_version')).toEqual(version);
      expect(await storedRows(db)).toBe(settled);
    });
  }));

test('an update that fails leaves the results as they were, and the next one closes them', () =>
  withReviewOverResults(async (_s, f, path) => {
    await saveRecording(f);
    const saved = await saveResult.answer(f, await sentenceSource(f), 'old');
    await asBefore(path);
    await correctSentence(f);
    const before = await storedRows(f.db);
    await reopened(path, async (db, failAt) => {
      // The last write of the step, after every result was closed.
      failAt(
        'DELETE FROM typed_deletion_markers WHERE (marker_table, source_id, kind) IN (VALUES',
      );
      await expect(launch(db)).rejects.toThrow('full');
      expect(await storedRows(db)).toBe(before);
      expect(await ourSchema(db)).toEqual([]);
    });
    await reopened(path, async db => {
      await launch(db);
      expect(await state.marked({ db }, saved)).toBe(true);
    });
  }));

test('an update without a correction closes nothing', () =>
  withReviewOverResults(async (_s, f, path) => {
    await saveRecording(f);
    const saved = await saveResult.answer(f, await sentenceSource(f), 'old');
    await asBefore(path);
    const before = await storedRows(f.db);
    await reopened(path, async db => {
      await launch(db);
      expect(await state.open({ db }, saved)).toBe(true);
      expect(missing(before, await storedRows(db))).toEqual({});
      // From now on the correction itself closes the result.
      await correctSentence({ repository: createRecordRepository(db) });
      expect(await state.marked({ db }, saved)).toBe(true);
    });
  }));
