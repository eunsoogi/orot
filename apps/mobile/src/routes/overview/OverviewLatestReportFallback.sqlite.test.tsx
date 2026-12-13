import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { seedStartupSavedReport } from './testSupport/startupSavedReportSeed';
import { mountStartupPreview } from './testSupport/startupPreviewHarness';
import {
  selectModel,
  spyValidation,
  withScene,
} from './testSupport/savedReportDisplayScene';
import { stockSender } from './testSupport/overviewPossibilityFixture';
import { render, screen } from '@testing-library/react-native';
import { apple } from '../../aiFeatures/integration/featureServiceFixtures';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { createOverviewHealthSummaryStorage } from './overviewHealthSummaryRead';
import { useOverviewHealthSummaryArtifact } from './useOverviewHealthSummaryArtifact';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { locateLatestOverviewPossibilitySession } from '../../generatedReports/readLatestOwnedPossibility';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic-unlocked' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
}));

let app: ReturnType<typeof captureOverviewAppState>;
beforeAll(() => {
  app = captureOverviewAppState();
});
afterAll(() => app.restore());

const readError = '저장한 질병 가능성 보고서를 불러오지 못했어요.';

/** #3150: an older build could leave a newer typed Possibility row that the
 * session-scoped display read does not accept (here, one saved without its
 * completed request row). At a Glance skips it for the newest report it can
 * show, in the startup preview and the live widget, with no revalidation. */
test.each(['same conversation', 'another conversation'] as const)(
  'an unreadable newer Possibility in %s falls back to the newest readable one',
  where =>
    withScene(async () => {
      const controller = new AbortController();
      const seeded = await seedStartupSavedReport(
        'possibility',
        controller.signal,
      );
      const store = seeded.newStore();
      let unmount: (() => Promise<void>) | undefined;
      const validation = spyValidation();
      try {
        const other =
          where === 'another conversation'
            ? await seeded.storage.continuousSession(
                { providerId: 'sample', modelId: 'synthetic-other' },
                'synthetic-other',
                '2026-10-08T00:00:00.000Z',
                controller.signal,
              )
            : undefined;
        const session = other?.id ?? 'selected';
        const later = '2026-10-09T00:00:00.000Z';
        await seeded.database.execute(
          `INSERT INTO conversation_artifacts (id, session_id, created_at, result_json)
           SELECT 'synthetic-old-build', ?, ?,
             json_set(result_json, '$.id', 'synthetic-old-build',
               '$.sessionId', ?, '$.createdAt', ?)
           FROM conversation_artifacts WHERE session_id = 'selected'
             AND json_type(result_json, '$.possibilityOriginal') IS NOT NULL`,
          [session, later, session, later],
        );
        expect(
          (
            await seeded.database.execute(
              "SELECT count(*) AS n FROM conversation_artifacts WHERE id = 'synthetic-old-build'",
            )
          ).rows[0]?.n,
        ).toBe(1);
        expect(
          await locateLatestOverviewPossibilitySession(seeded.database),
        ).toEqual({ id: 'selected', version: 0 });
        validation.reset();
        const preview = await mountStartupPreview(seeded.database);
        try {
          expect(screen.getByText(answer.observations)).toBeVisible();
          expect(screen.queryByText(readError)).toBeNull();
        } finally {
          await preview.unmount();
        }
        const live = other ?? { id: 'selected', version: 0, updatedAt: later };
        await store.attachExisting(live.id, live.version, live.updatedAt);
        const { send } = stockSender(seeded.fixture);
        ({ unmount } = await render(
          <seeded.Screen store={store} send={send} />,
        ));
        expect(await screen.findByText(answer.observations)).toBeVisible();
        expect(screen.queryByText(readError)).toBeNull();
        expect(send).not.toHaveBeenCalled();
        expect(validation.calls()).toEqual([0, 0, 0]);
      } finally {
        await unmount?.();
        store.dispose();
        validation.restore();
        controller.abort();
        seeded.close();
      }
    }),
);

/** #3150: the same for Health Record Summary. A newer Summary row whose
 * saved run is missing (as an older build could leave) is skipped for the
 * newest one the presentation reader shows. When none can be shown, the
 * widget still reports a failure rather than the create prompt. */
test.each(['older readable', 'none readable'] as const)(
  'an unreadable newer Summary: %s',
  mode =>
    withScene(async () => {
      const controller = new AbortController();
      const seeded = await seedStartupSavedReport('summary', controller.signal);
      const fixture = seeded.summaryFixture!;
      selectModel({ providerId: apple.provider.id, modelId: apple.modelId });
      const validation = spyValidation();
      const store = createConversationSessions(
        fixture.services.conversationSessionOptions!(),
      );
      let unmount: (() => Promise<void>) | undefined;
      try {
        await seeded.database.execute(
          `INSERT INTO conversation_artifacts (id, session_id, created_at, result_json)
           SELECT 'synthetic-old-build-summary', session_id, '2099-01-01T00:00:00.000Z',
             json_set(result_json, '$.id', 'synthetic-old-build-summary',
               '$.createdAt', '2099-01-01T00:00:00.000Z',
               '$.healthSummary.summaryId', 'synthetic-missing-run')
           FROM conversation_artifacts
           WHERE json_type(result_json, '$.healthSummary') IS NOT NULL`,
        );
        if (mode === 'none readable')
          await seeded.database.execute(
            "DELETE FROM conversation_artifacts WHERE id <> 'synthetic-old-build-summary' AND json_type(result_json, '$.healthSummary') IS NOT NULL",
          );
        validation.reset();
        const card = 'health-summary-card';
        const failed = '저장한 건강 기록 요약을 불러오지 못했어요.';
        const create =
          '아직 저장된 건강 기록 요약이 없어요. 기록의 주요 내용을 요약해 만들 수 있어요.';
        const preview = await mountStartupPreview(seeded.database);
        try {
          if (mode === 'older readable')
            expect(screen.getByTestId(card)).toBeVisible();
          else {
            expect(
              screen.getByText(
                /저장한 원본이나 연결을 확인할 수 없어요. 최근 목록/,
              ),
            ).toBeVisible();
            expect(screen.queryByText(create)).toBeNull();
          }
        } finally {
          await preview.unmount();
        }
        const openStorage = async () =>
          createOverviewHealthSummaryStorage(
            fixture.database,
            fixture.artifactStorage,
            () => true,
          );
        function Summary() {
          return (
            useOverviewHealthSummaryArtifact({
              active: true,
              store,
              services: fixture.services,
              openStorage,
              onOpenSource: jest.fn(),
              onLinkError: jest.fn(),
            }) ?? null
          );
        }
        await store.synchronizeModel();
        ({ unmount } = await render(<Summary />));
        if (mode === 'older readable') {
          expect(await screen.findByTestId(card)).toBeVisible();
          expect(screen.queryByText(failed)).toBeNull();
          expect(screen.getByText(/이전 요약/)).toBeVisible();
        } else {
          expect(
            await screen.findByText(/저장한 원본이나 연결을 확인할 수 없어요/),
          ).toBeVisible();
          expect(screen.queryByText(create)).toBeNull();
          expect(screen.queryByTestId(card)).toBeNull();
          expect(
            screen.queryByRole('button', { name: '다시 불러오기' }),
          ).toBeNull();
        }
        expect(validation.calls()).toEqual([0, 0, 0]);
      } finally {
        await unmount?.();
        store.dispose();
        validation.restore();
        controller.abort();
        seeded.close();
      }
    }),
);
