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
const prose = '기록을 보면 몇 가지 가능성이 있어요. 의사와 상의하세요.';
const external = {
  sourceKind: 'external_medical',
  sourceId: 'synthetic-publication-1',
  sourceRevision: 'r1',
  evidenceId: 'synthetic-publication-1',
  evidenceRevision: 'r1',
  effectiveTime: null,
  reviewState: 'unknown',
  locator: { kind: 'publication', id: 'synthetic-1' },
};

type Legacy =
  | 'prose answer'
  | 'literature source'
  | 'literature citation'
  | 'extra heading';
type Value = {
  answer: string;
  possibilityOriginal?: unknown;
  sources: unknown[];
  citations: unknown[];
};
const shapes: Record<Legacy, (value: Value) => void> = {
  'prose answer': value => {
    value.answer = prose;
  },
  'literature source': value => {
    value.sources.push({
      kind: 'literature',
      id: 'synthetic-publication-1',
      records: [],
      reference: external,
    });
  },
  'literature citation': value => {
    shapes['literature source'](value);
    value.citations.push(external);
  },
  'extra heading': value => {
    value.answer = value.answer.replace(
      answer.observations,
      `${answer.observations}\n### 세부\n항목`,
    );
  },
};

/** #3150: a Possibility saved before typed receipts (2026-11-26) has no
 * receipt; an older build could cite literature or answer outside the
 * template. At a Glance used to throw on every such report, so the card
 * failed even with an older one saved. Shown as saved now, startup and live,
 * with no revalidation and no request. */
test.each(Object.keys(shapes) as Legacy[])(
  'an older build’s Possibility (%s) is shown as saved',
  legacy =>
    withScene(async () => {
      const controller = new AbortController();
      const seeded = await seedStartupSavedReport(
        'possibility',
        controller.signal,
      );
      const store = seeded.newStore();
      const db = seeded.database;
      const validation = spyValidation();
      let unmount: (() => Promise<void>) | undefined;
      try {
        const base = (
          await db.execute(
            "SELECT id, result_json FROM conversation_artifacts WHERE session_id='selected' AND json_type(result_json,'$.possibilityOriginal') IS NOT NULL",
          )
        ).rows[0]!;
        const value = JSON.parse(String(base.result_json)) as Value;
        delete value.possibilityOriginal;
        shapes[legacy](value);
        await db.execute(
          'UPDATE conversation_artifacts SET result_json=? WHERE id=?',
          [JSON.stringify(value), base.id],
        );
        // The in-test UPDATE trigger marks the row changed; an older build's
        // original write did not.
        await db.execute('DELETE FROM conversation_invalid_parents');
        const shown =
          legacy === 'prose answer'
            ? prose
            : legacy === 'extra heading'
              ? /항목/
              : answer.observations;
        validation.reset();
        const preview = await mountStartupPreview(db);
        try {
          expect(screen.getByText(shown)).toBeOnTheScreen();
          expect(screen.queryByText(readError)).toBeNull();
        } finally {
          await preview.unmount();
        }
        await store.attachExisting('selected', 0, '2026-10-08T00:00:00.000Z');
        const { send } = stockSender(seeded.fixture);
        ({ unmount } = await render(
          <seeded.Screen store={store} send={send} />,
        ));
        expect(await screen.findByText(shown)).toBeOnTheScreen();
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

/** #3150 (QA): an older report in the template must not hide a newer one an
 * older build saved as prose. The newest saved report is shown. */
test('a newer prose report wins over an older one in the template', () =>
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
          "SELECT id, result_json FROM conversation_artifacts WHERE session_id='selected' AND json_type(result_json,'$.possibilityOriginal') IS NOT NULL",
        )
      ).rows[0]!;
      const value = JSON.parse(String(older.result_json)) as Value & {
        id: string;
        createdAt: string;
        entryIntent?: string;
      };
      expect(value.entryIntent).toBe('possibilities');
      const newer = 'synthetic-newer-prose';
      const later = '2026-10-09T00:00:00.000Z';
      delete value.possibilityOriginal;
      const question = 'synthetic newer question';
      Object.assign(value, {
        id: newer,
        createdAt: later,
        question,
        answer: prose,
      });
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
      expect(send).not.toHaveBeenCalled();
    } finally {
      await unmount?.();
      store.dispose();
      controller.abort();
      seeded.close();
    }
  }));
