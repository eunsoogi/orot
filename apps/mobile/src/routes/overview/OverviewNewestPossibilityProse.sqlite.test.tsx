import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { seedStartupSavedReport } from './testSupport/startupSavedReportSeed';
import { mountStartupPreview } from './testSupport/startupPreviewHarness';
import { withScene } from './testSupport/savedReportDisplayScene';
import { stockSender } from './testSupport/overviewPossibilityFixture';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';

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

const prose = '기록을 보면 몇 가지 가능성이 있어요. 의사와 상의하세요.';
const retrievedAt = '2026-10-08T00:00:00.000Z';
const literature = {
  sourceKind: 'external_medical',
  sourceId: 'europe-pmc',
  sourceRevision: `retrieved:${retrievedAt}`,
  evidenceId: 'MED:123',
  evidenceRevision: `retrieved:${retrievedAt}`,
  effectiveTime: null,
  reviewState: 'unknown',
  locator: {
    provider: 'Europe PMC',
    title: 'Synthetic stored literature',
    source: 'MED',
    recordId: '123',
    originalUrl: 'https://europepmc.org/article/MED/123',
    retrievedAt,
  },
};
type Saved = {
  id: string;
  createdAt: string;
  question: string;
  answer: string;
  entryIntent?: string;
  possibilityOriginal?: unknown;
  sources: unknown[];
  citations: unknown[];
};

/** #3150 (QA): At a Glance shows the newest saved Possibility whatever its
 * format or model. An older report in the template must not hide a newer one
 * an older build saved as prose, and the prose report's saved citations open
 * through the same archived handler, once per tap, with no revalidation. */
test('a newer prose report wins over an older one in the template, with its saved citations', () =>
  withScene(async () => {
    const controller = new AbortController();
    const seeded = await seedStartupSavedReport(
      'possibility',
      controller.signal,
    );
    const store = seeded.newStore();
    const db = seeded.database;
    let unmount: (() => Promise<void>) | undefined;
    try {
      const older = (
        await db.execute(
          "SELECT result_json FROM conversation_artifacts WHERE session_id='selected' AND json_type(result_json,'$.possibilityOriginal') IS NOT NULL",
        )
      ).rows[0]!;
      const value = JSON.parse(String(older.result_json)) as Saved;
      expect(value.entryIntent).toBe('possibilities');
      expect(value.citations.length).toBeGreaterThan(0);
      const newer = 'synthetic-newer-prose';
      const later = '2026-10-09T00:00:00.000Z';
      const question = 'synthetic newer question';
      delete value.possibilityOriginal;
      Object.assign(value, { id: newer, createdAt: later, question });
      value.answer = prose;
      value.sources.push({
        kind: 'literature',
        id: 'MED:123',
        records: [],
        reference: literature,
      });
      value.citations.push(literature);
      await db.execute(
        'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
        [newer, 'selected', later, JSON.stringify(value)],
      );
      await db.execute(
        `INSERT INTO conversation_requests (id, session_id, session_version, question, created_at, status, input_json)
         VALUES (?, 'selected', 0, ?, ?, 'completed', NULL)`,
        [newer, question, later],
      );
      await db.execute(
        "INSERT INTO conversation_completions (request_id, session_id, message_id) VALUES (?, 'selected', ?)",
        [newer, newer],
      );
      // The in-test write trigger marks rows changed; an older build's
      // original write did not.
      await db.execute('DELETE FROM conversation_invalid_parents');
      const preview = await mountStartupPreview(db);
      try {
        expect(screen.getByText(prose)).toBeOnTheScreen();
        expect(screen.queryByText(answer.observations)).toBeNull();
      } finally {
        await preview.unmount();
      }
      await store.attachExisting('selected', 0, later);
      const { send } = stockSender(seeded.fixture);
      ({ unmount } = await render(<seeded.Screen store={store} send={send} />));
      expect(await screen.findByText(prose)).toBeOnTheScreen();
      expect(screen.queryByText(answer.observations)).toBeNull();
      const buttons = value.citations.map((_, index) =>
        screen.getByTestId(`generated-report-source-citation-${index}`),
      );
      expect(buttons).toHaveLength(value.citations.length);
      expect(seeded.onOpenCitation).not.toHaveBeenCalled();
      await fireEvent.press(buttons[buttons.length - 1]!);
      expect(seeded.onOpenCitation).toHaveBeenCalledTimes(1);
      const [selection, citation] = seeded.onOpenCitation.mock.calls[0]!;
      expect(citation).toEqual(
        expect.objectContaining({ kind: 'external_medical' }),
      );
      expect(selection).toEqual(
        expect.objectContaining({
          target: expect.objectContaining({ turnId: newer }),
        }),
      );
      expect(send).not.toHaveBeenCalled();
    } finally {
      await unmount?.();
      store.dispose();
      controller.abort();
      seeded.close();
    }
  }));
