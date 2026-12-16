import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import {
  listGeneratedReports,
  listRecentMaterial,
} from '../../generatedReports/catalog';
import { protectedConversationCatalogRemoval } from '../../generatedReports/protectedConversationCatalogRemoval';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { date, setup } from '../testSupport/conversationHistoryDisplayFixture';

const question = '  Synthetic question?\nSecond line  ';
// The retained question still titles its conversation in History.
const title = { kind: 'question', text: question.slice(0, 36) } as const;

async function removeReport(
  f: Awaited<ReturnType<typeof setup>>,
  id: string,
  activate = false,
) {
  await f.save(id, { question, entryIntent: 'possibilities' });
  if (activate) expect((await selectSession(f.storage)).id).toBe('selected');
  const row = (await listGeneratedReports(f.db)).find(item => item.id === id);
  if (!row) throw new Error('Missing synthetic report');
  const confirm = await protectedConversationCatalogRemoval(
    f.db,
    db => db === f.db,
  )(row, new AbortController().signal, () => true);
  expect(await confirm?.()).toBe(true);
}

function selectSession(
  store: ReturnType<typeof createConversationArtifactStorage>,
) {
  return store.continuousSession(
    { providerId: 'synthetic-provider', modelId: 'synthetic-model' },
    'new-session',
    date,
    new AbortController().signal,
  );
}

test.each([false, true])(
  'History finds the sole authored question after reopening (existing active pointer: %s)',
  async activate => {
    const directory = mkdtempSync(join(tmpdir(), 'orot-question-history-'));
    const path = join(directory, 'history.sqlite');
    try {
      const f = await setup(path);
      try {
        await removeReport(f, 'target', activate);
      } finally {
        f.close();
      }
      const connection = openSqliteTestDatabase(path);
      try {
        const store = createConversationArtifactStorage(connection.database);
        const { items } = await store.listSessions();
        expect(items).toEqual([
          { id: 'selected', updatedAt: date, version: 0, title },
        ]);
        // Check discovery first so a direct pointer lookup cannot mask a missing list row.
        expect((await selectSession(store)).id).toBe('selected');
        const { id, version } = items[0]!;
        const page = await store.listTimeline(id, version, undefined, 10, true);
        expect(page.items.map(item => item.id)).toEqual(['target']);
        expect(
          await store.readSessionPresentationMany(id, version, ['target']),
        ).toEqual([
          {
            id: 'target',
            sessionId: id,
            createdAt: date,
            status: 'authored',
            question,
          },
        ]);
        expect(await store.read('target')).toBeNull();
        expect(await listGeneratedReports(connection.database)).toEqual([]);
        expect(await listRecentMaterial(connection.database)).toEqual([]);
      } finally {
        connection.close();
      }
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);

test('retained questions follow session visibility, undo, generation and deletion', async () => {
  const f = await setup();
  try {
    await removeReport(f, 'target');
    const sessions = async () => (await f.storage.listSessions()).items;
    const undo = await f.storage.hideSession('selected');
    expect(await sessions()).toEqual([]);
    const version = await f.storage.undoHiddenSession('selected', undo!);
    expect(await sessions()).toEqual([
      { id: 'selected', updatedAt: date, version, title },
    ]);
    // Simulate an obsolete question beside a current session with the same ID.
    await f.db.execute(
      'UPDATE conversation_removed_material_questions SET generation=generation+1',
    );
    expect(await sessions()).toEqual([]);
    await f.db.execute(
      'UPDATE conversation_removed_material_questions SET generation=generation-1',
    );
    expect(await sessions()).toHaveLength(1);
    await f.storage.deleteSession('selected');
    expect(await sessions()).toEqual([]);
    expect(
      (
        await f.db.execute(
          'SELECT id FROM conversation_removed_material_questions',
        )
      ).rows,
    ).toEqual([]);
  } finally {
    f.close();
  }
});

test('multiple retained questions count once across tied session pages', async () => {
  const f = await setup();
  try {
    await removeReport(f, 'first');
    await removeReport(f, 'second');
    await f.save('peer', { sessionId: 'foreign' });
    const page = await f.storage.listSessions(undefined, 1);
    expect(page.items.map(item => item.id)).toEqual(['selected']);
    expect(page.nextCursor).not.toBeNull();
    const next = await f.storage.listSessions(page.nextCursor!, 1);
    expect(next.items.map(item => item.id)).toEqual(['foreign']);
    expect(next.nextCursor).toBeNull();
  } finally {
    f.close();
  }
});
