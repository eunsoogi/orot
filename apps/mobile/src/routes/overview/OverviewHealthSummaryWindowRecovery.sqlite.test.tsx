import { render, screen } from '@testing-library/react-native';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createOverviewHealthSummaryStorage } from './overviewHealthSummaryRead';
import { Mounted } from './testSupport/summaryRecovery';
import { AppState } from 'react-native';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import {
  appendUnlinked,
  seed,
  reopen,
  originals,
  expectRecovered,
} from './testSupport/coldSummaryArchive';
jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../encounterReview/localEncounterProtection');
registerOverviewNativeSceneFixture();
const phase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
  jest
    .mocked(bindLocalProtectedDataGeneration)
    .mockReturnValue(async () => true);
});
afterEach(() => {
  AppState.currentState = phase;
});

async function legacy(mode: 'missing' | 'window' | 'conflict') {
  const s = await seed();
  const id = 'synthetic-older-client';
  await reopen(s, async db => {
    if (mode === 'missing') await appendUnlinked(db, s.summaryId);
    await db.execute('INSERT INTO conversation_request_identities VALUES(?)', [
      id,
    ]);
    await db.execute(
      'INSERT INTO conversation_requests(id,session_id,session_version,question,created_at,status) SELECT ?,session_id,session_version,question,created_at,status FROM conversation_requests WHERE id=?',
      [id, s.id],
    );
    await db.execute('INSERT INTO conversation_completions VALUES(?,?,?)', [
      id,
      s.lease.id,
      id,
    ]);
    if (mode !== 'missing') {
      const ref =
        mode === 'window'
          ? { summaryId: s.summaryId }
          : { summaryId: s.summaryId, window: null };
      await db.execute(
        "INSERT INTO conversation_artifacts SELECT ?,session_id,created_at,json_set(result_json,'$.id',?,'$.healthSummary',json(?)) FROM conversation_artifacts WHERE id=?",
        [id, id, JSON.stringify(ref), s.id],
      );
    }
    await db.execute('DELETE FROM conversation_artifacts WHERE id=?', [s.id]);
    s.neighbor = await originals(db, id);
  });
  return { ...s, id };
}
test.each(['missing', 'conflict'] as const)(
  'never guesses an absent turn or conflicts with an existing period (%s)',
  async mode => {
    const s = await legacy(mode);
    for (let i = 0; i < 2; i++)
      await reopen(s, async (db, read) => {
        expect(await read()).toMatchObject({
          previous: true,
          unrecoverable: true,
        });
        expect(await originals(db, s.id)).toEqual(s.neighbor);
      });
  },
);
test('an omitted period uses only the original, survives rollback and both subsequent opens', async () => {
  const s = await legacy('window');
  await reopen(s, async (db, read) => {
    jest
      .mocked(bindLocalProtectedDataGeneration)
      .mockReturnValueOnce(
        jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false),
      );
    await expect(read()).rejects.toThrow();
    expect(
      (
        await db.execute(
          "SELECT name FROM sqlite_master WHERE name='summary_window_links'",
        )
      ).rows,
    ).toHaveLength(0);
  });
  await expectRecovered(s);
  await expectRecovered(s);
  await reopen(s, async db => {
    const source = await createConversationArtifactStorage(
      db,
    ).readSelectedArchivedCitation(
      s.lease.id,
      s.lease.version,
      s.id,
      s.createdAt,
      0,
      { id: s.summaryId, revision: s.revision },
    );
    expect(source).toBeTruthy();
    expect(
      (await db.execute('SELECT artifact_id FROM summary_window_links')).rows,
    ).toEqual([{ artifact_id: s.id }]);
    await db.execute('DELETE FROM conversation_artifacts WHERE id=?', [s.id]);
    expect(
      (await db.execute('SELECT artifact_id FROM summary_window_links')).rows,
    ).toHaveLength(0);
  });
});

test('an unlinked saved original offers explicit analysis without a reload loop on both opens', async () => {
  const s = await legacy('missing');
  await reopen(s, async db => {
    await db.execute('DELETE FROM conversation_artifacts WHERE session_id=?', [
      s.lease.id,
    ]);
  });
  for (let i = 0; i < 2; i++)
    await reopen(s, async (db, _read, store) => {
      const sendRagMessage = jest.fn();
      const storage = createOverviewHealthSummaryStorage(
        db,
        createConversationArtifactStorage(db),
        () => true,
      );
      const openStorage = jest.fn(async () => storage);
      const view = await render(
        <Mounted
          active
          store={store}
          services={{ sendRagMessage }}
          openStorage={openStorage}
          onOpenSource={jest.fn()}
          onLinkError={jest.fn()}
        />,
      );
      try {
        expect(
          await screen.findByText(/최근 목록에서 저장본을 확인해 주세요/),
        ).toBeVisible();
        expect(
          screen.queryByRole('button', { name: '다시 불러오기' }),
        ).toBeNull();
        expect(screen.getByRole('button', { name: '분석하기' })).toBeEnabled();
        expect(sendRagMessage).not.toHaveBeenCalled();
        expect(openStorage).toHaveBeenCalledTimes(1);
      } finally {
        await view.unmount();
      }
    });
});
