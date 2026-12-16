import {
  setup,
  date,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { savedHealthPattern as result } from '../../storage/testSupport/savedHealthPatternFixture';
import { listGeneratedReports, listRecentMaterial } from '../catalog';
import { createGeneratedReportReader } from '../readers';
import { prepareConversationCatalogRemoval } from '../conversationCatalogExclusions';
import { selectPossibilityCandidates } from '../selectPossibilityCandidates';
import { t } from '../../i18n';

type Archive = Awaited<ReturnType<typeof setup>>;
const owner = { current: () => true, confirmProtected: async () => true };
const save = (f: Archive) =>
  f.save('comparison', {
    healthPattern: result,
    sources: [f.personal],
    citations: [f.personal.reference],
  });

// Simulate stored shapes that today's writer refuses to create, without
// rewriting an existing answer or disabling its protection triggers.
async function seed(
  f: Archive,
  id: string,
  fields: object,
  status = 'completed',
) {
  const value = {
    id,
    sessionId: 'selected',
    createdAt: date,
    question: 'Synthetic question',
    answer: 'Private text',
    status: 'complete',
    sources: [f.personal],
    citations: [f.personal.reference],
    healthPattern: result,
    ...fields,
  };
  await f.db.execute(
    'INSERT INTO conversation_requests(id,session_id,session_version,question,created_at,status) VALUES(?,?,0,?,?,?)',
    [id, 'selected', value.question, date, status],
  );
  if (status === 'completed')
    await f.db.execute(
      'INSERT INTO conversation_completions(request_id,session_id,message_id) VALUES(?,?,?)',
      [id, 'selected', id],
    );
  await f.db.execute(
    'INSERT INTO conversation_artifacts(id,session_id,created_at,result_json) VALUES(?,?,?,?)',
    [id, 'selected', date, JSON.stringify(value)],
  );
}

test('the shared metadata filter rejects unsuccessful, missing, mixed and uncommitted results', async () => {
  const f = await setup(':memory:');
  try {
    await seed(f, 'missing', { healthPattern: undefined });
    await seed(f, 'null', { healthPattern: null });
    await seed(f, 'ordinary', {
      healthPattern: undefined,
      answer: '건강 패턴 찾기',
    });
    await seed(f, 'failed', { status: 'failed' });
    await seed(f, 'partial', { status: 'partial' });
    await seed(f, 'unsupported', {
      healthPattern: { ...result, status: 'not-comparable' },
    });
    await seed(f, 'cancelled', {}, 'cancelled');
    await seed(f, 'interrupted', {}, 'interrupted');
    await seed(f, 'wrong-session', { sessionId: 'foreign' });
    await seed(f, 'mixed', { entryIntent: 'possibilities' });
    await seed(f, 'two-reports', { dailyReport: {} });
    await save(f);
    for (const list of [listRecentMaterial, listGeneratedReports])
      expect((await list(f.db)).map(item => item.id)).toEqual(['comparison']);
    expect(
      await selectPossibilityCandidates(f.db, undefined, 'overview'),
    ).toEqual([]);
  } finally {
    f.close();
  }
});

test('an obsolete comparison plan shows only the saved unavailable copy and can still be deleted', async () => {
  const f = await setup(':memory:');
  try {
    await seed(f, 'outdated', {
      healthPattern: { ...result, planId: 'retired' },
    });
    const reader = createGeneratedReportReader(
      f.db,
      undefined,
      db => db === f.db,
    );
    const [row] = await reader.list();
    if (!row) throw Error('Expected an owned comparison');
    expect(await reader.read(row, new AbortController().signal)).toEqual({
      paragraphs: [],
      savedReportCreatedAt: date,
      warning: t('healthPatterns.savedUnavailable'),
    });
    const remove = await prepareConversationCatalogRemoval(f.db, row, owner);
    expect(await remove?.()).toBe(true);
    expect(await reader.list()).toEqual([]);
    expect((await f.display([row.id]))[0]?.status).toBe('authored');
  } finally {
    f.close();
  }
});

test.each(['delete', 'clear'])(
  'retiring the conversation by %s revokes the tap and prepared deletion',
  async action => {
    const f = await setup(':memory:');
    try {
      await save(f);
      const reader = createGeneratedReportReader(
        f.db,
        undefined,
        db => db === f.db,
      );
      const [row] = await reader.list();
      if (!row) throw Error('Expected a comparison');
      const remove = await prepareConversationCatalogRemoval(f.db, row, owner);
      expect(remove).toBeDefined();
      if (action === 'delete') await f.storage.deleteSession('selected');
      else
        await f.db.execute(
          'UPDATE conversation_artifact_generation SET generation=generation+1',
        );
      expect(await reader.list()).toEqual([]);
      expect(await listRecentMaterial(f.db)).toEqual([]);
      expect(await reader.read(row, new AbortController().signal)).toBeNull();
      expect(await remove?.()).toBe(false);
    } finally {
      f.close();
    }
  },
);

test('failed cleanup rolls back the comparison and authored question', async () => {
  const f = await setup(':memory:');
  try {
    await save(f);
    const [row] = await listGeneratedReports(f.db);
    if (!row) throw Error('Expected a comparison');
    await f.db.execute(
      "CREATE TRIGGER reject_delete BEFORE DELETE ON conversation_requests BEGIN SELECT RAISE(ABORT,'synthetic failure'); END",
    );
    const remove = await prepareConversationCatalogRemoval(f.db, row, owner);
    await expect(remove?.()).rejects.toThrow('synthetic failure');
    expect(await listRecentMaterial(f.db)).toEqual([row]);
    expect(await listGeneratedReports(f.db)).toEqual([row]);
    expect((await f.display([row.id]))[0]).toMatchObject({
      status: 'complete',
      healthPattern: result,
    });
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

test.each(['pending', 'completed', 'other conversation'])(
  'a prepared deletion checks the selected conversation at commit (%s)',
  async change => {
    const f = await setup(':memory:');
    try {
      await save(f);
      const [row] = await listGeneratedReports(f.db);
      const remove = await prepareConversationCatalogRemoval(f.db, row!, owner);
      expect(remove).toBeDefined();
      if (change === 'pending')
        await f.storage.startRequest({
          id: 'later',
          sessionId: 'selected',
          sessionVersion: 0,
          question: 'Another question',
          createdAt: date,
        });
      else
        await f.save('later', {
          sessionId: change === 'completed' ? 'selected' : 'foreign',
        });
      const allowed = change === 'other conversation';
      expect(await remove?.()).toBe(allowed);
      expect(await remove?.()).toBe(false);
      expect((await f.display(['comparison']))[0]?.status).toBe(
        allowed ? 'authored' : 'complete',
      );
      for (const list of [listGeneratedReports, listRecentMaterial])
        expect((await list(f.db)).map(item => item.id)).toEqual(
          allowed ? [] : ['comparison'],
        );
      if (change === 'completed')
        expect((await f.display(['later']))[0]?.status).toBe('complete');
    } finally {
      f.close();
    }
  },
);
