import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/readOnlyKeychain';
import { readOverviewEarlierSessionPossibility } from './readOverviewEarlierSessionPossibility';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { seedStartupSavedReport } from './testSupport/startupSavedReportSeed';
import { mountStartupPreview } from './testSupport/startupPreviewHarness';
import {
  removeSavedConversation,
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
import { locateLatestOverviewPossibilitySession } from '../../generatedReports/readLatestOwnedPossibility';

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
      const preview = await mountStartupPreview(seeded.database);
      try {
        expect(screen.getByText(answer.observations)).toBeVisible();
      } finally {
        await preview.unmount();
      }
      await store.attachExisting(owner.id, owner.version, owner.updatedAt);
      const { send } = stockSender(seeded.fixture);
      ({ unmount } = await render(<seeded.Screen store={store} send={send} />));
      expect(await screen.findByText(answer.observations)).toBeVisible();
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
      // Return to the previously selected model. Its real, fresh lease stays
      // active while the two independently saved conversations are deleted.
      const returned = await seeded.storage.continuousSession(
        seeded.model,
        'synthetic-return-to-second',
        '2026-10-08T00:00:00.000Z',
        controller.signal,
      );
      expect(returned.id).not.toBe(owner.id);
      expect(returned.id).not.toBe('selected');
      selectModel(seeded.model);
      validation.reset();
      const reopened = await mountStartupPreview(seeded.database);
      try {
        expect(screen.getByText(answer.observations)).toBeVisible();
        await removeSavedConversation(
          seeded.database,
          seeded.storage,
          owner.id,
        );
        await waitFor(async () =>
          expect(
            await locateLatestOverviewPossibilitySession(seeded.database),
          ).toEqual({ id: 'selected', version: 0 }),
        );
        expect(await screen.findByText(answer.observations)).toBeVisible();
        await removeSavedConversation(
          seeded.database,
          seeded.storage,
          'selected',
        );
        await waitFor(() =>
          expect(screen.queryByText(answer.observations)).toBeNull(),
        );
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
