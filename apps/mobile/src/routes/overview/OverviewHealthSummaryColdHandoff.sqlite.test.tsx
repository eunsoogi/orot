import { render, screen, waitFor } from '@testing-library/react-native';
import { apple } from '../../aiFeatures/integration/featureServiceFixtures';
import { captureOverviewSummary } from '../../conversationTools/overviewSummaryReceipt';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createOverviewHealthSummaryStorage } from './overviewHealthSummaryRead';
import { readStartupOverviewReports } from './readStartupOverviewReports';
import {
  StartupOverviewReportInputs,
  useStartupOverviewReportViews,
} from './StartupOverviewReportViews';
import { selectModel, withScene } from './testSupport/savedReportDisplayScene';
import {
  seed,
  reopen,
  link,
  appendUnlinked,
  originals,
} from './testSupport/coldSummaryArchive';
import { Mounted } from './testSupport/summaryRecovery';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../encounterReview/localEncounterProtection');
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
}));

test('cold preview never adopts an older body as latest and live recovery survives restart', () =>
  withScene(async () => {
    const model = { providerId: apple.provider.id, modelId: apple.modelId };
    selectModel(model);
    jest
      .mocked(bindLocalProtectedDataGeneration)
      .mockReturnValue(async () => true);
    const s = await seed();
    const signal = new AbortController().signal;
    await reopen(s, async db => {
      await createConversationArtifactStorage(db).continuousSession(
        model,
        'startup',
        s.createdAt,
        signal,
      );
      await db.execute(
        'DELETE FROM conversation_completions WHERE request_id=?',
        [s.id],
      );
    });
    for (const first of [true, false])
      await reopen(s, async (db, _read, store) => {
        const isCurrentDatabase = (owner: typeof db) => owner === db;
        const reports = await readStartupOverviewReports({
          database: db,
          isCurrentDatabase,
          signal,
          selected: new Set(['summary']),
        });
        try {
          expect(reports.summary.status).toBe('ready');
          if (first) {
            expect(reports.summary).toMatchObject({ previous: true });
            expect(reports.handoff?.summary).toBeUndefined();
            expect(await link(db, s.id)).toHaveLength(0);
          } else {
            expect(reports.handoff?.summary?.target.summary).toEqual({
              id: s.summaryId,
              revision: s.revision,
            });
          }
          const storage = createConversationArtifactStorage(db);
          const sendRagMessage = jest.fn();
          const view = await render(
            <StartupOverviewReportInputs.Provider
              value={{ state: 'checked', reports }}
            >
              <Mounted
                active
                store={store}
                services={{ sendRagMessage }}
                openStorage={async () =>
                  createOverviewHealthSummaryStorage(
                    db,
                    storage,
                    isCurrentDatabase,
                  )
                }
                onOpenSource={jest.fn()}
                onLinkError={jest.fn()}
              />
            </StartupOverviewReportInputs.Provider>,
          );
          try {
            await waitFor(() =>
              expect(
                captureOverviewSummary(store, store.getSnapshot().activeId),
              ).toMatchObject({
                artifactId: s.id,
                summaryId: s.summaryId,
                revision: s.revision,
              }),
            );
            expect(screen.queryByText(/이전 요약/)).toBeNull();
            expect(sendRagMessage).not.toHaveBeenCalled();
            expect(await link(db, s.id)).toEqual([{ message_id: s.id }]);
          } finally {
            await view.unmount();
          }
        } finally {
          reports.retire();
        }
      });
  }));

function Preview() {
  return useStartupOverviewReportViews().summary ?? null;
}
test.each(
  (
    ['quarantine', 'interrupted', 'interrupted with deletion history'] as const
  ).flatMap(mode => [true, false].map(older => [mode, older] as const)),
)(
  'startup and live detail explain %s identically with an older report: %s',
  (mode, older) =>
    withScene(async () => {
      const model = { providerId: apple.provider.id, modelId: apple.modelId };
      selectModel(model);
      jest
        .mocked(bindLocalProtectedDataGeneration)
        .mockReturnValue(async () => true);
      const s = await seed();
      const signal = new AbortController().signal;
      await reopen(s, async db => {
        await createConversationArtifactStorage(db).continuousSession(
          model,
          'startup',
          s.createdAt,
          signal,
        );
        if (mode !== 'quarantine') {
          await appendUnlinked(db, s.summaryId);
          if (!older)
            await db.execute(
              'DELETE FROM conversation_artifacts WHERE session_id=?',
              [s.lease.id],
            );
          if (mode === 'interrupted with deletion history')
            await db.execute(
              'INSERT INTO conversation_deleted_artifacts VALUES(?)',
              ['conversation:unrelated'],
            );
          s.neighbor = await originals(db, s.id);
          return;
        }
        if (!older)
          await db.execute('DELETE FROM conversation_artifacts WHERE id<>?', [
            s.id,
          ]);
        await db.execute(
          "UPDATE summary_period_policy SET status='quarantined' WHERE summary_id=?",
          [s.summaryId],
        );
      });
      for (let i = 0; i < 2; i++)
        await reopen(s, async (db, _read, store) => {
          const isCurrentDatabase = (owner: typeof db) => owner === db;
          const reports = await readStartupOverviewReports({
            database: db,
            isCurrentDatabase,
            signal,
            selected: new Set(['summary']),
          });
          const sendRagMessage = jest.fn();
          const openStorage = async () =>
            createOverviewHealthSummaryStorage(
              db,
              createConversationArtifactStorage(db),
              isCurrentDatabase,
            );
          const input = { state: 'checked', reports } as const;
          const view = await render(
            <StartupOverviewReportInputs.Provider value={input}>
              <Preview />
            </StartupOverviewReportInputs.Provider>,
          );
          try {
            const text = older
              ? /이전 요약을 보여 드려요. 최근 목록/
              : /저장한 원본이나 연결을 확인할 수 없어요. 최근 목록/;
            expect(screen.getByText(text)).toBeVisible();
            expect(reports.handoff?.summary).toBeUndefined();
            await view.rerender(
              <StartupOverviewReportInputs.Provider value={input}>
                <Mounted
                  active
                  store={store}
                  services={{ sendRagMessage }}
                  openStorage={openStorage}
                  onOpenSource={jest.fn()}
                  onLinkError={jest.fn()}
                />
              </StartupOverviewReportInputs.Provider>,
            );
            expect(await screen.findByText(text)).toBeVisible();
            expect(
              screen.queryByRole('button', { name: '다시 불러오기' }),
            ).toBeNull();
            expect(sendRagMessage).not.toHaveBeenCalled();
            if (mode !== 'quarantine') {
              expect(await originals(db, s.id)).toEqual(s.neighbor);
              return;
            }
            expect(
              (
                await db.execute(
                  'SELECT status FROM summary_period_policy WHERE summary_id=?',
                  [s.summaryId],
                )
              ).rows,
            ).toEqual([{ status: 'quarantined' }]);
          } finally {
            await view.unmount();
            reports.retire();
          }
        });
    }),
);
