import '../../../test-support/mocks/conversationExecution';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, View } from 'react-native';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { ensureConversationArtifactSchema } from '../../storage/conversationArtifactSchemaAdmission';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { overviewHealthSummaryFixture } from './testSupport/overviewHealthSummaryFixture';
import { createOverviewHealthSummaryStorage } from './overviewHealthSummaryRead';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';

registerOverviewNativeSceneFixture();

function Summary(props: OverviewHealthSummaryOwner) {
  return <View>{useOverviewHealthSummaryArtifact(props)}</View>;
}

/** Without per-write re-reads, real losses must arrive through the committed
 * deletion, clear and conversation visibility events that product paths emit. */
test.each([
  'report deleted',
  'local data cleared',
  'conversation hidden',
] as const)('a displayed saved Possibility is removed when %s', async mode => {
  const f = await healthContextFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  installProtection();
  const { newStore, Screen, database, storage } = await openFixture(f);
  const { send, generate } = stockSender(f);
  const store = newStore();
  let unmount: (() => Promise<void>) | undefined;
  try {
    await store.attachExisting('selected', 0, now);
    ({ unmount } = await render(<Screen store={store} send={send} />));
    await fireEvent.press(screen.getByTestId('overview-create-possibility'));
    expect(await screen.findByText(answer.observations)).toBeVisible();
    const { items } = await storage.list('selected');
    await act(async () => {
      if (mode === 'conversation hidden')
        await storage.hideSession('selected', 0);
      else {
        for (const { id } of items)
          await database.execute(
            'DELETE FROM conversation_artifacts WHERE id = ?',
            [id],
          );
        if (mode === 'report deleted') notifyLocalSourceDeleted();
        else notifyLocalDataCleared();
      }
    });
    await waitFor(() =>
      expect(screen.queryByText(answer.observations)).toBeNull(),
    );
    expect(generate).toHaveBeenCalledTimes(1);
  } finally {
    await unmount?.();
    store.dispose();
    AppState.currentState = previous;
    f.close();
  }
});

test.each(['summary deleted', 'local data cleared'] as const)(
  'a displayed saved Summary is removed when %s',
  async mode => {
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () => 'active',
      protectedDataAvailable: async () => true,
      begin: async () => true,
      isActive: async () => true,
      end: jest.fn(),
      subscribe: () => () => {},
    });
    const f = await overviewHealthSummaryFixture();
    const database = guardedNativeDatabase(f.database);
    await ensureConversationArtifactSchema(database);
    const owned = (candidate: typeof database) => candidate === database;
    const storage = createOverviewHealthSummaryStorage(
      database,
      createConversationArtifactStorage(database, owned),
      owned,
    );
    const store = createConversationSessions(
      f.services.conversationSessionOptions!(),
    );
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      await store.synchronizeModel();
      view = await render(
        <Summary
          active
          store={store}
          services={f.services}
          openStorage={async () => storage}
          onOpenSource={jest.fn()}
          onLinkError={jest.fn()}
        />,
      );
      const create = 'overview-artifact-health-summary-create';
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      await fireEvent.press(screen.getByTestId(create));
      expect(await screen.findByTestId('health-summary-card')).toBeVisible();
      const lease = store.savedReportLease(store.getSnapshot().activeId)!;
      const turnId = (await storage.newestSummary!(lease))?.id;
      const [row] = await storage.readSessionPresentationMany(
        lease.id,
        lease.version,
        [turnId!],
      );
      const summaryId =
        row?.status === 'complete'
          ? row.healthSummary?.reference.summaryId
          : undefined;
      if (!summaryId) throw new Error('Missing the saved synthetic Summary.');
      await act(async () => {
        await database.execute(
          'DELETE FROM symptom_summary_runs WHERE id = ?',
          [summaryId],
        );
        if (mode === 'summary deleted') notifyLocalSourceDeleted();
        else notifyLocalDataCleared();
      });
      await waitFor(() =>
        expect(screen.queryByTestId('health-summary-card')).toBeNull(),
      );
      expect(f.synthesize).toHaveBeenCalledTimes(1);
    } finally {
      await view?.unmount();
      store.dispose();
      AppState.currentState = previous;
      f.close();
    }
  },
);
