import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { restoreHistoricalPatternRows } from '../../routes/testSupport/historicalPatternStoredFixture';
import { completeCanonicalLocalStorageSetup } from '../canonicalLocalStorageSetup';
import { agentMemoryDatabaseFacade } from '../agentMemoryDatabaseFacade';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { t } from '../../i18n';

jest.setTimeout(120_000);

const tables = async (database: ReturnType<typeof agentMemoryDatabaseFacade>) =>
  (
    await database.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('conversation_session_list', 'conversation_session_list_pending', 'conversation_artifact_titles') ORDER BY name",
    )
  ).rows.map(row => row.name);

/** Open the file the way the app does on launch and finish its setup. */
async function launch(path: string) {
  const connection = openSqliteTestDatabase(path, 'deferred');
  const primary = guardedNativeDatabase(connection.database);
  await runMigrations(primary);
  await completeCanonicalLocalStorageSetup(
    primary,
    createRecordRepository(primary),
    () => true,
  );
  const database = agentMemoryDatabaseFacade(primary);
  const storage = createConversationArtifactStorage(database);
  return { connection, database, storage };
}

async function expectSavedContentReadable(
  f: Awaited<ReturnType<typeof launch>>,
) {
  // Saved Health Pattern results open from Records, not as unavailable.
  const reader = createGeneratedReportReader(
    f.database,
    undefined,
    db => db === f.database,
  );
  const rows = await reader.list();
  const patterns = rows.filter(row =>
    ['old-ready', 'old-no-difference'].includes(row.id),
  );
  expect(patterns.map(row => row.id).sort()).toEqual([
    'old-no-difference',
    'old-ready',
  ]);
  for (const row of patterns) {
    const body = await reader.read(row, new AbortController().signal);
    expect(body).not.toBeNull();
    expect(
      (body as { healthPattern?: { status?: string } }).healthPattern?.status,
    ).toMatch(/^(ready|no-meaningful-difference)$/u);
    expect(body?.warning).not.toBe(t('healthPatterns.savedUnavailable'));
    expect(JSON.stringify(body)).not.toContain('불러오지 못했어요');
  }
  // History lists the conversation with its saved title, and opening it
  // restores every saved answer through the saved display path.
  const { items } = await f.storage.listSessions();
  expect(items).toEqual([
    {
      id: 'selected',
      updatedAt: '2026-12-15T16:05:00.000Z',
      version: 0,
      title: { kind: 'question', text: 'Synthetic near-equal comparison' },
    },
  ]);
  const page = await conversationSavedHistoryDisplayOption(
    async () => f.storage,
  )('selected', 0, new AbortController().signal);
  expect(page.rows.map(row => [row.id, row.kind]).sort()).toEqual([
    ['old-no-difference', 'answer'],
    ['old-other', 'answer'],
    ['old-ready', 'answer'],
  ]);
  expect(
    page.rows.some(
      row =>
        row.kind === 'answer' &&
        row.answer === 'Previously committed synthetic answer',
    ),
  ).toBe(true);
}

test('a database written before the History activity records upgrades without losing saved patterns or conversations', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'orot-history-upgrade-'));
  const path = join(scratch, 'protected.sqlite');
  try {
    // Rows exported from the earlier writer, with that writer's schema.
    const oldBytes = await restoreHistoricalPatternRows(path);
    const before = openSqliteTestDatabase(path, 'deferred');
    try {
      expect(await tables(before.database)).toEqual([]);
    } finally {
      before.close();
    }
    // Launch setup installs the History records on the earlier file.
    const first = await launch(path);
    try {
      await expectSavedContentReadable(first);
      expect(await tables(first.database)).toEqual([
        'conversation_artifact_titles',
        'conversation_session_list',
        'conversation_session_list_pending',
      ]);
      // The upgrade copied titles and settled records; no answer changed.
      expect(
        (
          await first.database.execute(
            'SELECT id, question, treatment FROM conversation_artifact_titles ORDER BY id',
          )
        ).rows,
      ).toEqual([
        {
          id: 'old-no-difference',
          question: 'Synthetic near-equal comparison',
          treatment: 0,
        },
        {
          id: 'old-other',
          question: 'Synthetic prior possibility',
          treatment: 0,
        },
        {
          id: 'old-ready',
          question: 'Synthetic significant comparison',
          treatment: 0,
        },
      ]);
      expect(
        (
          await first.database.execute(
            'SELECT count(*) AS n FROM conversation_session_list_pending',
          )
        ).rows,
      ).toEqual([{ n: 0 }]);
      expect(
        (
          await first.database.execute(
            'SELECT id,created_at,result_json FROM conversation_artifacts ORDER BY id',
          )
        ).rows,
      ).toEqual(oldBytes);
    } finally {
      first.connection.close();
    }
    // A second launch runs setup again without changing the schema.
    const second = await launch(path);
    try {
      const cookie = (await second.database.execute('PRAGMA schema_version'))
        .rows;
      await expectSavedContentReadable(second);
      expect(
        (await second.database.execute('PRAGMA schema_version')).rows,
      ).toEqual(cookie);
      expect(
        (
          await second.database.execute(
            'SELECT id,created_at,result_json FROM conversation_artifacts ORDER BY id',
          )
        ).rows,
      ).toEqual(oldBytes);
    } finally {
      second.connection.close();
    }
  } finally {
    rmSync(scratch, { force: true, recursive: true });
  }
});
