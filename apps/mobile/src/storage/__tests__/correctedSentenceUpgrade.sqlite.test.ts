import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/localAndMemoryStorage';
import { createRecordRepository } from '@orot/storage';
import {
  everyRead,
  pastRecord,
} from '../../agent/visitQuestions/testSupport/reviewMemoryScene';
import {
  saveSecondQuestion,
  withReviewOverResults,
} from '../../agent/visitQuestions/testSupport/reviewOverResults';
import {
  publishCarriedSummary,
  readCarriedSummary,
} from '../carriedSummaryStore';
import { storedRows, turnAt } from '../testSupport/closedAnswers';
import {
  correctSentence,
  recordSource,
  saveRecording,
  sentenceSource,
} from '../testSupport/correctedSentences';
import {
  asBefore,
  missing,
  ourSchema,
  reopened,
  saveToolStep,
  tempMarkers,
} from '../testSupport/correctedSentenceUpgrade';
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
    await saveToolStep(f.db, 'call', 'generated_summary', 'old-summary');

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
    // Notes of the app about one run of it. They hold no saved result.
    expect(Object.keys(gone).sort()).toEqual([
      'recent_catalog_revision_v1',
      'recent_record_deletions',
    ]);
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

    // A second start changes neither the schema nor a stored row, except for
    // those notes about the start before.
    const settled = await storedRows(f.db);
    await reopened(path, async db => {
      const version = await db.execute('PRAGMA schema_version');
      await launch(db);
      expect(await db.execute('PRAGMA schema_version')).toEqual(version);
      const now = await storedRows(db);
      expect(missing(now, settled)).toEqual({});
      expect(Object.keys(missing(settled, now))).toEqual([
        'recent_record_deletions',
      ]);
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
      await correctSentence({ repository: createRecordRepository(db) });
      expect(await state.marked({ db }, saved)).toBe(true);
    });
  }));

test.each<[string, string[][]]>([
  [
    'kept_with_marked_memory',
    [['kept_with_marked_memory', '', 'reviewed_memory']],
  ],
  ['closing_earlier_results', [['closing_earlier_results', '', 'upgrade']]],
  [
    'both temporary markers',
    [
      ['kept_with_marked_memory', '', 'reviewed_memory'],
      ['closing_earlier_results', '', 'upgrade'],
    ],
  ],
])(
  'the update finishes and clears both temporary markers with pre-existing marker(s): %s',
  (_, existing) =>
    withReviewOverResults(async (_s, f, path) => {
      await saveRecording(f);
      const used = await sentenceSource(f);
      const saved = await saveResult.summary(f, used, 'old-summary');
      await f.save(
        'uncommitted',
        { sources: [used], citations: [used.reference] },
        false,
      );
      await saveToolStep(f.db, 'call', 'generated_summary', 'old-summary');
      await asBefore(path);
      await correctSentence(f);
      for (const row of existing)
        await f.db.execute(
          'INSERT INTO typed_deletion_markers (marker_table, source_id, kind) VALUES (?, ?, ?)',
          [...row],
        );
      await reopened(path, async db => {
        await launch(db);
        expect(await state.marked({ db }, saved)).toBe(true);
        expect(
          (
            await db.execute(
              `SELECT 1 FROM typed_deletion_markers WHERE ${tempMarkers}`,
            )
          ).rows,
        ).toEqual([]);
        expect(
          (
            await db.execute(
              "SELECT id FROM conversation_artifacts WHERE id = 'uncommitted'",
            )
          ).rows,
        ).toHaveLength(1);
        expect(
          (await db.execute('SELECT call_id FROM conversation_tool_events'))
            .rows,
        ).toHaveLength(1);
      });
    }),
);
