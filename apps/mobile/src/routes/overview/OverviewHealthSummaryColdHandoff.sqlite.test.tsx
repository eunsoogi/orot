import { render, screen, waitFor } from '@testing-library/react-native';
import { apple } from '../../aiFeatures/integration/featureServiceFixtures';
import { captureOverviewSummary } from '../../conversationTools/overviewSummaryReceipt';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createOverviewHealthSummaryStorage } from './overviewHealthSummaryRead';
import { readStartupOverviewReports } from './readStartupOverviewReports';
import { StartupOverviewReportInputs } from './StartupOverviewReportViews';
import { selectModel, withScene } from './testSupport/savedReportDisplayScene';
import { seed, reopen, link } from './testSupport/coldSummaryArchive';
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
