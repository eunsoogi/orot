import type { SqlDatabase } from '@orot/storage';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { openMigratedConnection } from '../../../test-support/withMigratedDatabase';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  setup,
  date,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  allowed,
  tablesNaming,
} from '../../storage/testSupport/savedDailyReportDays';
import { savedHealthPattern as pattern } from '../../storage/testSupport/savedHealthPatternFixture';
import { listSavedPatternAttachments } from '../../storage/savedPatternAttachment';
import {
  listGeneratedReports,
  listRecentMaterial,
  readProtectedOrdinaryCatalog,
} from '../catalog';
import { prepareConversationCatalogRemoval } from '../conversationCatalogExclusions';
import { deletePreparedVisitQuestions } from '../../storage/deletePreparedVisitQuestions';
import { createGeneratedReportReader } from '../readers';

type Fixture = Awaited<ReturnType<typeof setup>>;
const answer = 'Synthetic text of the marked comparison';
const signal = new AbortController().signal;

const save = (f: Fixture, id = 'pattern') =>
  f.save(id, {
    answer,
    healthPattern: pattern,
    sources: [f.personal],
    citations: [f.personal.reference],
  });
const mark = (db: SqlDatabase) =>
  db.execute("INSERT INTO conversation_invalid_parents VALUES ('pattern')");
const rewrite = (db: SqlDatabase) =>
  db.execute(
    "UPDATE conversation_artifacts SET result_json = json_set(result_json, '$.modelId', 'synthetic-rewritten') WHERE id = 'pattern'",
  );
const parentUpdate = async (db: SqlDatabase) =>
  String(
    (
      await db.execute(
        "SELECT sql FROM sqlite_master WHERE name='conversation_parent_update'",
      )
    ).rows[0]?.sql,
  );
/** The rule of the first builds that saved a comparison (b0573fb34). */
const firstBuildRewrite = async (db: SqlDatabase) => {
  const current = await parentUpdate(db);
  const descendants = `WITH RECURSIVE descendants(id) AS (
    SELECT artifact_id FROM conversation_artifact_sources WHERE record_kind = 'generated_conversation' AND record_id = OLD.id
    UNION SELECT s.artifact_id FROM conversation_artifact_sources s JOIN descendants d ON s.record_kind = 'generated_conversation' AND s.record_id = d.id
  ) SELECT id FROM descendants`;
  await db.execute('DROP TRIGGER conversation_parent_update');
  await db.execute(`CREATE TRIGGER conversation_parent_update AFTER UPDATE ON conversation_artifacts
    WHEN OLD.id IS NOT NEW.id OR OLD.session_id IS NOT NEW.session_id OR OLD.created_at IS NOT NEW.created_at OR OLD.result_json IS NOT NEW.result_json BEGIN
      INSERT INTO conversation_invalid_parents (id) SELECT OLD.id WHERE NOT EXISTS (SELECT 1 FROM conversation_invalid_parents WHERE id = OLD.id);
      INSERT INTO conversation_deleted_artifacts (id) SELECT DISTINCT d.id FROM (${descendants}) d WHERE NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts x WHERE x.id = d.id);
      DELETE FROM conversation_artifacts WHERE id IN (${descendants}); END`);
  await rewrite(db);
  await db.execute('DROP TRIGGER conversation_parent_update');
  await db.execute(current);
};
const markedStored = async (db: SqlDatabase) =>
  (
    await db.execute(
      'SELECT a.id FROM conversation_artifacts a JOIN conversation_invalid_parents i ON i.id = a.id ORDER BY a.id',
    )
  ).rows.map(row => row.id);
const listsOf = async (db: SqlDatabase) => ({
  records: (await listGeneratedReports(db, undefined, true)).map(r => r.id),
  recent: (await listRecentMaterial(db)).map(r => r.id),
  glance: (await readProtectedOrdinaryCatalog(db)).map(r => r.id),
  picker: (await listSavedPatternAttachments(db, () => true)).map(r => r.id),
});

/** One conversation with a comparison, closed and reopened on disk. */
async function reopened(
  close: (db: SqlDatabase) => Promise<unknown>,
  run: (
    db: SqlDatabase,
    storage: ReturnType<typeof createConversationArtifactStorage>,
  ) => Promise<void>,
) {
  const directory = mkdtempSync(join(tmpdir(), 'marked-pattern-'));
  const path = join(directory, 'synthetic.sqlite');
  try {
    const f = await setup(path);
    try {
      await save(f);
      await close(f.db);
    } finally {
      f.close();
    }
    const next = await openMigratedConnection(
      createHealthEvidenceTestDatabase(path),
    );
    try {
      const storage = createConversationArtifactStorage(next.database);
      await storage.currentGeneration();
      await run(next.database, storage);
    } finally {
      next.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

const states = [
  ['only marked', mark],
  ['rewritten by the current rule', rewrite],
  ['rewritten by the first rule', firstBuildRewrite],
] as const;

test.each(states)(
  'a comparison that was %s keeps its text and no screen shows it',
  (_name, close) =>
    reopened(close, async (db, storage) => {
      expect(await markedStored(db)).toEqual(['pattern']);
      expect(await tablesNaming(db, [answer])).toEqual([
        'conversation_artifacts',
      ]);
      expect(await listsOf(db)).toEqual({
        records: [],
        recent: [],
        glance: [],
        picker: [],
      });
      const row = {
        key: 'conversation:pattern',
        id: 'pattern',
        origin: 'conversation',
        kind: 'health_pattern',
        createdAt: date,
        unavailable: false,
      } as const;
      for (const unavailable of [false, true]) {
        const item = { ...row, unavailable };
        const reader = createGeneratedReportReader(
          db,
          undefined,
          owner => owner === db,
        );
        expect(await reader.read(item, signal)).toBeNull();
        expect(
          await prepareConversationCatalogRemoval(db, item, allowed),
        ).toBeUndefined();
      }
      // The conversation is listed without a title, and opens with no trace of
      // the question or the answer.
      const { items } = await storage.listSessions();
      expect(items.map(item => item.id)).toEqual(['selected']);
      expect(items[0]).not.toHaveProperty('title');
      expect(
        await storage.readSessionPresentationMany('selected', 0, ['pattern']),
      ).toEqual([null]);
      const shown = await conversationSavedHistoryDisplayOption(
        async () => storage as never,
      )('selected', 0, signal);
      expect(shown.rows).toEqual([]);
    }),
);

test.each(states)(
  'deleting the conversation removes a comparison that was %s',
  (_name, close) =>
    reopened(close, async (db, storage) => {
      const version = await storage.hideSession('selected', 0);
      expect(await tablesNaming(db, [answer])).toEqual([
        'conversation_artifacts',
      ]);
      await storage.finalizeHiddenSession('selected', version!);
      expect(await tablesNaming(db, [answer, 'Synthetic question'])).toEqual(
        [],
      );
    }),
);

test('erasing all data removes a marked comparison', async () => {
  const f = await setup();
  try {
    await save(f);
    await mark(f.db);
    await f.repository.deleteAllLocalData();
    expect(await tablesNaming(f.db, [answer, 'Synthetic question'])).toEqual(
      [],
    );
  } finally {
    f.close();
  }
});

test('without the mark the same row opens again with its saved text', () =>
  reopened(mark, async (db, storage) => {
    await db.execute('DELETE FROM conversation_invalid_parents');
    expect(await listsOf(db)).toEqual({
      records: ['pattern'],
      recent: ['pattern'],
      glance: ['pattern'],
      picker: ['pattern'],
    });
    expect(
      await storage.readSessionPresentationMany('selected', 0, ['pattern']),
    ).toEqual([expect.objectContaining({ answer, healthPattern: pattern })]);
  }));

test.each([
  [
    'deleting the cited record',
    (f: Fixture) =>
      f.db.execute('DELETE FROM health_observations WHERE id = ?', [
        f.inside.id,
      ]),
    true,
  ],
  [
    'hiding the conversation and undoing it',
    async (f: Fixture) => {
      const version = await f.storage.hideSession('selected', 0);
      await f.storage.undoHiddenSession('selected', version!);
    },
    true,
  ],
  [
    'deleting it in Records',
    async (f: Fixture) => {
      const row = (await listGeneratedReports(f.db, undefined, true)).find(
        item => item.id === 'pattern',
      )!;
      expect(
        await (
          await prepareConversationCatalogRemoval(f.db, row, allowed)
        )?.(),
      ).toBe(true);
    },
    false,
  ],
  [
    'deleting its conversation',
    (f: Fixture) => f.storage.deleteSession('selected'),
    false,
  ],
])('%s never leaves a stored comparison marked', async (_name, act, stays) => {
  const f = await setup();
  try {
    await save(f);
    await act(f);
    expect(await markedStored(f.db)).toEqual([]);
    const { rows } = await f.db.execute(
      "SELECT id FROM conversation_artifacts WHERE id = 'pattern'",
    );
    expect(rows).toHaveLength(stays ? 1 : 0);
    // A deleted comparison cannot be saved again under its old mark.
    if (!stays) await expect(save(f)).rejects.toThrow();
    expect(await markedStored(f.db)).toEqual([]);
  } finally {
    f.close();
  }
});

test('the one app write that marks a stored answer reaches Visit Questions only', async () => {
  const f = await setup();
  try {
    const visitQuestions = {
      appointmentId: 'visit',
      candidates: ['question', 'unsaved'].map(id => ({
        identity: { id },
        questionText: 'Synthetic ' + id,
      })),
    };
    await f.db.execute(
      "INSERT INTO visit_questions(id,effective_at,recorded_at,ingested_at,payload_json) VALUES ('question',?1,?1,?1,?2)",
      [date, JSON.stringify({ appointmentId: 'visit' })],
    );
    await f.db.execute(
      "INSERT INTO conversation_artifacts VALUES ('visit-answer','selected',?,?)",
      [date, JSON.stringify({ visitQuestions })],
    );
    await save(f);
    // The writer refuses an answer that holds both results.
    await expect(
      f.save('both', {
        healthPattern: pattern,
        sources: [f.personal],
        citations: [f.personal.reference],
        visitQuestions: visitQuestions as never,
      }),
    ).rejects.toThrow('cannot be saved');
    await f.db.transaction(async tx => {
      await deletePreparedVisitQuestions(tx, 'visit', ['question']);
    });
    expect(await markedStored(f.db)).toEqual(['visit-answer']);
    expect((await listsOf(f.db)).records).toContain('pattern');
  } finally {
    f.close();
  }
});
