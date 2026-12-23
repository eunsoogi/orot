import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/readOnlyKeychain';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { seedStartupSavedReport } from './testSupport/startupSavedReportSeed';
import { mountStartupPreview } from './testSupport/startupPreviewHarness';
import {
  spyValidation,
  withScene,
} from './testSupport/savedReportDisplayScene';
import { stockSender } from './testSupport/overviewPossibilityFixture';
import { render, screen } from '@testing-library/react-native';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { locateLatestOverviewPossibilitySession } from '../../generatedReports/readLatestOwnedPossibility';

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
