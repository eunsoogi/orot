import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { seedStartupSavedReport } from './testSupport/startupSavedReportSeed';
import { mountStartupPreview } from './testSupport/startupPreviewHarness';
import {
  selectModel,
  spyValidation,
  withScene,
} from './testSupport/savedReportDisplayScene';
import { screen } from '@testing-library/react-native';
import { apple } from '../../aiFeatures/integration/featureServiceFixtures';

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

const card = 'health-summary-card';
const failed = '저장한 건강 기록 요약을 불러오지 못했어요.';
const create =
  '아직 저장된 건강 기록 요약이 없어요. 기록의 주요 내용을 요약해 만들 수 있어요.';

/** #3150: a Summary an older build saved before period policies (before
 * 2026-11-18) can be held back as `quarantined` when its contributing data
 * cannot be verified. The newest Summary the reader can show is shown; with
 * only held-back ones left, the card reports a failure, never the create
 * prompt. No revalidation runs. */
test.each(['older current', 'all held back'] as const)(
  'a held-back newer Summary: %s',
  mode =>
    withScene(async () => {
      const controller = new AbortController();
      const seeded = await seedStartupSavedReport('summary', controller.signal);
      const db = seeded.database;
      selectModel({ providerId: apple.provider.id, modelId: apple.modelId });
      const validation = spyValidation();
      try {
        const summaryId = (
          await db.execute(
            "SELECT json_extract(result_json, '$.healthSummary.summaryId') AS id FROM conversation_artifacts WHERE json_type(result_json, '$.healthSummary') IS NOT NULL",
          )
        ).rows[0]?.id as string;
        const held = 'synthetic-held-summary';
        await db.execute(
          `INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json)
           SELECT ?, '2099-01-01T00:00:00.000Z', model_name, json_set(result_json, '$.id', ?)
           FROM symptom_summary_runs WHERE id = ?`,
          [held, held, summaryId],
        );
        await db.execute(
          "INSERT INTO summary_period_policy (summary_id, status) VALUES (?, 'quarantined')",
          [held],
        );
        await db.execute(
          `INSERT INTO conversation_artifacts (id, session_id, created_at, result_json)
           SELECT 'synthetic-held-artifact', session_id, '2099-01-01T00:00:00.000Z',
             json_set(result_json, '$.id', 'synthetic-held-artifact',
               '$.createdAt', '2099-01-01T00:00:00.000Z',
               '$.healthSummary.summaryId', ?)
           FROM conversation_artifacts
           WHERE json_type(result_json, '$.healthSummary') IS NOT NULL`,
          [held],
        );
        if (mode === 'all held back')
          await db.execute(
            "UPDATE summary_period_policy SET status = 'quarantined' WHERE summary_id = ?",
            [summaryId],
          );
        validation.reset();
        const preview = await mountStartupPreview(db);
        try {
          if (mode === 'older current') {
            expect(screen.getByTestId(card)).toBeVisible();
            expect(screen.getByText(/이전 요약/)).toBeVisible();
            expect(screen.queryByText(failed)).toBeNull();
          } else {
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
        expect(validation.calls()).toEqual([0, 0, 0]);
      } finally {
        validation.restore();
        controller.abort();
        seeded.close();
      }
    }),
);
