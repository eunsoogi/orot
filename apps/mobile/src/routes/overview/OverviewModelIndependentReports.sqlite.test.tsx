import { readOverviewEarlierSessionPossibility } from './readOverviewEarlierSessionPossibility';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { seedStartupSavedReport } from './testSupport/startupSavedReportSeed';
import { mountStartupPreview } from './testSupport/startupPreviewHarness';
import {
  hideThenUndo,
  selectModel,
  spyValidation,
  withScene,
} from './testSupport/savedReportDisplayScene';
import { stockSender } from './testSupport/overviewPossibilityFixture';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { locateLatestOverviewPossibilitySession } from '../../generatedReports/readLatestOwnedPossibility';
import { locateNewestOverviewSummary } from './overviewNewestSavedSummary';
import { createOverviewHealthSummaryStorage } from './overviewHealthSummaryRead';
import { apple } from '../../aiFeatures/integration/featureServiceFixtures';
import { useOverviewHealthSummaryArtifact } from './useOverviewHealthSummaryArtifact';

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

/** #3150: At a Glance shows the latest saved report whichever model saved
 * it. Model A saved; models B and then C are selected, so no one-step
 * display link reaches A's conversation. A's report shows, read as saved;
 * after C saves its own, C's is the latest. */
test('saved Possibility shows across model changes, newest save wins', () =>
  withScene(async () => {
    const controller = new AbortController();
    const seeded = await seedStartupSavedReport(
      'predecessor',
      controller.signal,
    );
    const third = { providerId: 'sample', modelId: 'third-model' };
    const owner = await seeded.storage.continuousSession(
      third,
      'synthetic-third',
      '2026-10-07T00:00:00.000Z',
      controller.signal,
    );
    selectModel(third);
    const validation = spyValidation();
    const store = seeded.newStore();
    const cleanup = [store.dispose];
    let unmount: (() => Promise<void>) | undefined;
    try {
      expect(
        await locateLatestOverviewPossibilitySession(seeded.database),
      ).toEqual({ id: 'selected', version: 0 });
      const earlierPossibility = await readOverviewEarlierSessionPossibility(
        seeded.database,
        { id: 'selected', version: 0 },
        controller.signal,
        {
          isCurrentDatabase: candidate => candidate === seeded.database,
          retireSelection: () => {},
        },
      );
      expect(earlierPossibility).toMatchObject({
        savedReportCreatedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      });
      expect(earlierPossibility).not.toHaveProperty('conversationSources');
      validation.reset();
      // The only saved report: hiding its conversation empties the widget,
      // an undo shows it again, in the open preview and the live widget.
      const cycle = () =>
        hideThenUndo(
          seeded.database,
          seeded.storage,
          'selected',
          () =>
            waitFor(() =>
              expect(screen.queryByText(answer.observations)).toBeNull(),
            ),
          () => screen.findByText(answer.observations),
        );
      const preview = await mountStartupPreview(seeded.database);
      try {
        expect(screen.getByText(answer.observations)).toBeVisible();
        await cycle();
      } finally {
        await preview.unmount();
      }
      await store.attachExisting(owner.id, owner.version, owner.updatedAt);
      const { send } = stockSender(seeded.fixture);
      ({ unmount } = await render(<seeded.Screen store={store} send={send} />));
      expect(await screen.findByText(answer.observations)).toBeVisible();
      await cycle();
      expect(validation.calls()).toEqual([0, 0, 0]);

      // Model C saves a new report: it is now the latest.
      await unmount();
      Object.assign(seeded.continuous, {
        id: owner.id,
        modelId: third.modelId,
        updatedAt: owner.updatedAt,
      });
      const saving = seeded.newStore();
      cleanup.push(saving.dispose);
      await saving.attachExisting(owner.id, owner.version, owner.updatedAt);
      ({ unmount } = await render(
        <seeded.Screen store={saving} send={send} />,
      ));
      expect(await screen.findByText(answer.observations)).toBeVisible();
      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      expect(send).toHaveBeenCalledTimes(1);
      await waitFor(async () =>
        expect(
          await locateLatestOverviewPossibilitySession(seeded.database),
        ).toEqual({ id: owner.id, version: owner.version }),
      );
      expect(await screen.findByText(answer.observations)).toBeVisible();
      await unmount();
      unmount = undefined;
      validation.reset();
      const reopened = await mountStartupPreview(seeded.database);
      try {
        expect(screen.getByText(answer.observations)).toBeVisible();
      } finally {
        await reopened.unmount();
      }
      expect(validation.calls()).toEqual([0, 0, 0]);
    } finally {
      await unmount?.();
      for (const dispose of cleanup) dispose();
      validation.restore();
      controller.abort();
      seeded.close();
    }
  }));

test('saved Health Record Summary shows across model changes, newest save wins', () =>
  withScene(async () => {
    const controller = new AbortController();
    const seeded = await seedStartupSavedReport(
      'summary rollover',
      controller.signal,
    );
    const fixture = seeded.summaryFixture!;
    // Model A saved the Summary; another model's conversation is the latest.
    // Now the user selects model B, whose own conversation is not created.
    const modelB = { providerId: apple.provider.id, modelId: apple.modelId };
    selectModel(modelB);
    const validation = spyValidation();
    const store = createConversationSessions(
      fixture.services.conversationSessionOptions!(),
    );
    let unmount: (() => Promise<void>) | undefined;
    try {
      const pointer = (
        await seeded.database.execute(
          'SELECT s.id, s.version FROM conversation_active_model m JOIN conversation_artifact_sessions s ON s.id = m.session_id',
        )
      ).rows[0] as { id: string; version: number };
      const earlier = await locateNewestOverviewSummary(
        seeded.database,
        pointer,
      );
      expect(earlier?.lease.id).not.toBe(pointer.id);
      validation.reset();
      const card = 'health-summary-card';
      const cycle = () =>
        hideThenUndo(
          seeded.database,
          seeded.storage,
          earlier!.lease.id,
          () => waitFor(() => expect(screen.queryByTestId(card)).toBeNull()),
          () => screen.findByTestId(card),
        );
      const preview = await mountStartupPreview(seeded.database);
      try {
        expect(screen.getByTestId(card)).toBeVisible();
        await cycle();
      } finally {
        await preview.unmount();
      }
      expect(validation.calls()).toEqual([0, 0, 0]);

      // The stock At a Glance storage, with its latest-report locator.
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
      // The selected model's own (new, empty) conversation.
      await store.synchronizeModel();
      const live = store.savedReportLease(store.getSnapshot().activeId)!;
      expect(live.id).not.toBe(earlier?.lease.id);
      ({ unmount } = await render(<Summary />));
      expect(await screen.findByTestId('health-summary-card')).toBeVisible();
      expect(validation.calls()).toEqual([0, 0, 0]);

      // Hiding the conversation that owns it removes it; an undo restores it.
      await cycle();
      expect(validation.calls()).toEqual([0, 0, 0]);

      // A Summary saved later in the newly selected model's conversation is
      // the latest. (The stock fixture cannot run a second Summary, so this
      // checks the locator over a later synthetic row in that conversation.)
      await seeded.database.execute(
        `INSERT INTO conversation_artifacts (id, session_id, created_at, result_json)
         SELECT 'synthetic-later-summary', ?, '2099-01-01T00:00:00.000Z', result_json
         FROM conversation_artifacts WHERE id = ?`,
        [live.id, earlier!.id],
      );
      expect(
        await locateNewestOverviewSummary(seeded.database, live),
      ).toMatchObject({
        id: 'synthetic-later-summary',
        lease: live,
      });
    } finally {
      await unmount?.();
      store.dispose();
      validation.restore();
      controller.abort();
      seeded.close();
    }
  }));
