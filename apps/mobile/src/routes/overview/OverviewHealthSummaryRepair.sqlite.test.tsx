import { AppState } from 'react-native';
import { screen, render } from '@testing-library/react-native';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { Mounted } from './testSupport/summaryRecovery';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import {
  createOverviewHealthSummaryStorage,
  readOverviewHealthSummary,
} from './overviewHealthSummaryRead';
import {
  seed,
  reopen,
  link,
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
test.each([false, true])(
  'missing completion survives another cold session (pre-counter %s)',
  async legacy => {
    const s = await seed();
    await reopen(s, async db => {
      if (legacy) {
        await db.execute(
          'DELETE FROM generated_summary_catalog_revisions WHERE summary_id=?',
          [s.summaryId],
        );
        await db.execute(
          'INSERT INTO saved_health_summary_refs VALUES(?,?,?,?)',
          [s.summaryId, s.id, s.revision, s.createdAt],
        );
      }
      await db.execute(
        'DELETE FROM conversation_completions WHERE request_id=?',
        [s.id],
      );
    });
    await expectRecovered(s);
    await expectRecovered(s);
  },
);
test.each([
  'interrupted',
  'stale',
  'legacy',
  'damaged',
  'missing',
  'ambiguous',
  'no revision',
  'stale bookmark',
] as const)(
  'cold %s stays unavailable with an identified previous report',
  async mode => {
    const s = await seed();
    await reopen(s, async db => {
      await db.execute(
        'DELETE FROM conversation_completions WHERE request_id=?',
        [s.id],
      );
      if (mode === 'no revision')
        await db.execute(
          'DELETE FROM generated_summary_catalog_revisions WHERE summary_id=?',
          [s.summaryId],
        );
      if (mode === 'stale bookmark')
        await db.execute(
          'INSERT INTO saved_health_summary_refs VALUES(?,?,?,?)',
          [s.summaryId, s.id, 'old', s.createdAt],
        );
      if (mode === 'interrupted')
        await db.execute(
          "UPDATE conversation_requests SET status='interrupted' WHERE id=?",
          [s.id],
        );
      if (mode === 'stale')
        await db.execute(
          "INSERT INTO conversation_completions VALUES(?,?,'other')",
          [s.id, s.lease.id],
        );
      if (mode === 'legacy')
        await db.execute(
          "UPDATE summary_period_policy SET status='quarantined' WHERE summary_id=?",
          [s.summaryId],
        );
      if (mode === 'damaged')
        await db.execute(
          "UPDATE symptom_summary_runs SET result_json='{}' WHERE id=?",
          [s.summaryId],
        );
      if (mode === 'missing')
        await db.execute('DELETE FROM symptom_summary_runs WHERE id=?', [
          s.summaryId,
        ]);
      if (mode === 'ambiguous')
        await db.execute(
          "INSERT INTO conversation_completions VALUES('other',?,?)",
          [s.lease.id, s.id],
        );
    });
    for (let i = 0; i < 2; i++)
      await reopen(s, async (db, read) => {
        const before = await originals(db, s.id);
        expect(await read()).toMatchObject({
          status: 'saved',
          previous: true,
          unrecoverable: true,
        });
        expect(await link(db, s.id)).toEqual(
          mode === 'stale' ? [{ message_id: 'other' }] : [],
        );
        expect(await originals(db, s.id)).toEqual(before);
      });
  },
);

test.each(['locked', 'lost before commit', 'interrupted insert'] as const)(
  'repair rolls back on %s and a new session recovers safely',
  async mode => {
    const s = await seed();
    await reopen(s, async (db, read) => {
      await db.execute(
        'DELETE FROM conversation_completions WHERE request_id=?',
        [s.id],
      );
      if (mode === 'interrupted insert') {
        await db.execute(
          "CREATE TEMP TRIGGER stop_repair AFTER INSERT ON conversation_completions BEGIN SELECT RAISE(ABORT,'synthetic interruption'); END",
        );
      } else {
        const confirm = jest.fn(async () => false);
        if (mode === 'lost before commit') confirm.mockResolvedValueOnce(true);
        jest
          .mocked(bindLocalProtectedDataGeneration)
          .mockReturnValueOnce(confirm);
      }
      await expect(read()).rejects.toThrow();
      expect(await link(db, s.id)).toHaveLength(0);
      expect(await originals(db, s.id)).toEqual(s.neighbor);
    });
    await expectRecovered(s);
    await expectRecovered(s);
  },
);
test.each(['hidden', 'deleted', 'withdrawn', 'replaced'] as const)(
  'no restoration of %s authority',
  async mode => {
    const s = await seed();
    await reopen(s, async db => {
      await db.execute(
        'DELETE FROM conversation_completions WHERE request_id=?',
        [s.id],
      );
      if (mode === 'hidden')
        await db.execute(
          'UPDATE conversation_artifact_sessions SET hidden=1 WHERE id=?',
          [s.lease.id],
        );
      if (mode === 'deleted')
        await db.execute(
          'INSERT INTO conversation_deleted_artifacts(id) VALUES(?)',
          [s.id],
        );
      if (mode === 'withdrawn')
        await db.execute(
          "INSERT INTO conversation_artifact_withdrawn_sources VALUES(?,'health_observation','withdrawn')",
          [s.id],
        );
      if (mode === 'replaced')
        await db.execute(
          'UPDATE generated_summary_catalog_revisions SET revision=2 WHERE summary_id=?',
          [s.summaryId],
        );
    });
    for (let i = 0; i < 2; i++)
      await reopen(
        s,
        async (db, read) => {
          expect(await read()).not.toMatchObject({ target: { turnId: s.id } });
          expect(await link(db, s.id)).toHaveLength(0);
        },
        mode === 'hidden',
      );
  },
);
test('a read-only preview cannot repair and the live detail explains an unavailable original without reload', async () => {
  const s = await seed();
  await reopen(s, async (db, _read, store) => {
    await db.execute(
      'DELETE FROM conversation_completions WHERE request_id=?',
      [s.id],
    );
    const storage = createConversationArtifactStorage(db);
    const open = (mode: 'preview' | 'live') => async () =>
      createOverviewHealthSummaryStorage(db, storage, () => true, mode);

    expect(
      await readOverviewHealthSummary(
        open('preview'),
        s.lease,
        undefined,
        () => true,
      ),
    ).toMatchObject({ previous: true });
    expect(await link(db, s.id)).toHaveLength(0);
    await db.execute(
      "UPDATE summary_period_policy SET status='quarantined' WHERE summary_id=?",
      [s.summaryId],
    );
    const sendRagMessage = jest.fn();
    const view = await render(
      <Mounted
        active
        store={store}
        services={{ sendRagMessage }}
        openStorage={open('live')}
        onOpenSource={jest.fn()}
        onLinkError={jest.fn()}
      />,
    );
    try {
      expect(await screen.findByText(/이전 요약/)).toBeVisible();
      expect(
        screen.queryByRole('button', { name: '다시 불러오기' }),
      ).toBeNull();
      expect(screen.getByRole('button', { name: '분석하기' })).toBeVisible();
      expect(sendRagMessage).not.toHaveBeenCalled();
    } finally {
      await view.unmount();
    }
  });
});
