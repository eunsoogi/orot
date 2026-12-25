import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/localAndMemoryStorage';
import { deleteMemory } from '../../../storage/testSupport/deletedMemoryText';
import {
  insertMemory,
  memoryOver,
} from '../../../storage/testSupport/memoriesOverSources';
import { createReviewedVisitQuestionRecord } from '../persistenceRecords';
import { visitQuestionCitationKey } from '../evidence';
import { appointment, citation, now } from '../testSupport/persistenceFixtures';
import { refusals } from '../testSupport/refusedReferences';
import {
  everyRead,
  pastRecord,
  withReviewMemory,
  wording,
} from '../testSupport/reviewMemoryScene';
import {
  saveSecondQuestion,
  withReviewOverResults,
} from '../testSupport/reviewOverResults';

const source = (kind: 'meal_record' | 'conversation_photo', id: string) => ({
  conversationSources: [
    {
      ...{
        kind,
        id,
        revision: 'synthetic',
        occurredAt: now,
        label: 'Synthetic',
      },
      ...(kind === 'conversation_photo' && { observation: 'Synthetic photo' }),
    },
  ],
});
test.each([
  ['edited', 'UPDATE meal_entries SET payload_json = \'{"id":"x"}\''],
  ['deleted', "UPDATE meal_entries SET deleted_at = '2026-10-08T00:00:00Z'"],
])('a cited meal is %s, also when that is undone', (_name, sql) =>
  withReviewMemory('excerpt', async s => {
    for (const id of ['meal', 'other'])
      await s.database.execute(
        `INSERT INTO meal_entries (id, effective_at, local_date, ingested_at, payload_json) VALUES (?, ?, '2026-10-07', ?, '{}')`,
        [id, now, now],
      );
    await saveSecondQuestion(s, source('meal_record', 'meal'));
    await s.database.execute(`${sql} WHERE id = 'other'`);
    expect(await s.aiReads()).toEqual(everyRead('v0,v2'));
    await s.database.execute(`${sql} WHERE id = 'meal'`);
    await s.database.execute(
      "UPDATE meal_entries SET payload_json = '{}', deleted_at = NULL WHERE id = 'meal'",
    );
    expect(await s.aiReads()).toEqual(everyRead());
    expect(await s.listed()).toContainEqual(pastRecord('v0,v2'));
  }),
);

test('a photo of a conversation that is deleted', () =>
  withReviewOverResults(async (s, f) => {
    for (const [id, session] of [
      ['reply', 'selected'],
      ['reply-other', 'foreign'],
    ])
      await f.db.execute(
        "INSERT INTO conversation_direct_photo_replies (id, session_id, created_at, reply_text) VALUES (?, ?, ?, 'Synthetic')",
        [id!, session!, now],
      );
    await saveSecondQuestion(s, source('conversation_photo', 'reply#1'));
    await f.storage.hideSession('foreign', 0);
    expect(await s.aiReads()).toEqual(everyRead('v0,v2'));
    await f.storage.hideSession('selected', 0);
    await f.storage.undoHiddenSession('selected', 1);
    expect(await s.aiReads()).toEqual(everyRead());
    expect(await s.listed()).toContainEqual(pastRecord('v0,v2'));
  }));

const digest = 'a'.repeat(64);
const generation = {
  ...{ version: 1, caveats: [] },
  sources: [
    {
      ...{ sourceKind: 'reviewed_memory', sourceId: 'cited' },
      ...{ evidenceId: 'cited', sourceDigest: digest, evidenceDigest: digest },
    },
  ],
};
test.each([
  ['now', { citedMemoryIds: ['cited'] }],
  ['by an earlier build', { generation }],
])('a cited memory is deleted, with the link saved %s', (_name, link) =>
  withReviewMemory('excerpt', async s => {
    for (const id of ['cited', 'other'])
      await insertMemory(s.database, memoryOver(id, [{ id: `gone-${id}` }]));
    await saveSecondQuestion(s, link);
    await deleteMemory(s.database, 'other');
    expect((await s.aiReads()).key).toEqual(['v0,v2']);
    expect(await deleteMemory(s.database, 'cited')).toBe(true);
    expect(await s.aiReads()).toEqual(everyRead());
    expect(await s.listed()).toContainEqual(pastRecord('v0,v2'));
    // The next save leaves that question out, so it is not withdrawn again.
    await s.save(await s.reopen());
    expect(await s.aiReads()).toEqual(everyRead('v0'));
  }),
);

test('a new question keeps the ID of a memory that it cites', () => {
  const cited = {
    ...citation,
    ...{ sourceKind: 'reviewed_memory' as const },
    ...{ sourceId: 'cited', evidenceId: 'cited' },
  };
  const metadata = { sourceRecordIds: ['source-1'], sourceRecordRevisions: [] };
  const record = createReviewedVisitQuestionRecord({
    ...{ appointment, appointmentId: appointment.id, position: 1, now },
    question: {
      ...{ identity: { id: 'new' }, questionText: wording(0) },
      ...{ rationale: '합성 이유예요.', priority: 'routine' as const },
      citations: [cited, cited],
    },
    metadataByCitation: new Map([
      [visitQuestionCitationKey(cited), { ...metadata, sourceDates: [] }],
    ]),
  });
  expect(record.citedMemoryIds).toEqual(['cited']);
});

test.each([
  [
    'an AI answer that was deleted',
    "UPDATE conversation_artifacts SET result_json = json_set(result_json, '$.answer', 'Rewritten') WHERE id = 'answer'",
  ],
  [
    'a health summary that was deleted',
    "UPDATE symptom_summary_runs SET result_json = json_set(result_json, '$.rewritten', 1) WHERE id = 'summary'",
  ],
  [
    'a research result that was deleted',
    "UPDATE research_artifacts SET snapshot_json = json_set(snapshot_json, '$.generatedText', 'Rewritten') WHERE id = 1",
  ],
  [
    'an AI answer that was deleted',
    "INSERT INTO conversation_invalid_parents(id) VALUES ('answer')",
  ],
  [
    'a health summary that was deleted',
    "INSERT INTO conversation_invalid_summaries(id) VALUES ('summary')",
  ],
])('questions and answers outlive a rewritten result: %s, %s', (name, sql) =>
  withReviewOverResults(async (s, f) => {
    await saveSecondQuestion(s, await refusals[name]!.cite(s, f));
    await s.database.execute(
      `INSERT INTO visit_question_records(id, effective_at, recorded_at, ingested_at, payload_json)
        SELECT 'answer-' || id, effective_at, recorded_at, ingested_at, json_object('id', 'answer-' || id, 'questionId', id,
          'appointmentId', ?, 'revision', 1, 'answer', 'Written by the person', 'editOrigin', 'user', 'questionSources', json_array(json(payload_json)))
        FROM visit_questions`,
      [appointment.id],
    );
    const answers = 'SELECT * FROM visit_question_records ORDER BY id';
    const before = [
      await s.questionRows(),
      (await s.database.execute(answers)).rows,
      await s.stored(),
    ];
    expect(before[1]).toHaveLength(2);
    await s.database.execute(sql);
    expect([
      await s.questionRows(),
      (await s.database.execute(answers)).rows,
      await s.stored(),
    ]).toEqual(before);
    expect((await s.reopen()).map(row => row.questionText)).toEqual([
      wording(0),
      wording(2),
    ]);
    expect(await s.aiReads()).toEqual(everyRead());
    expect(await s.listed()).toContainEqual(pastRecord('v0,v2'));
    // A new save leaves the question over the rewritten result out.
    await s.save(await s.reopen());
    expect(await s.aiReads()).toEqual(everyRead('v0'));
  }),
);
