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
import * as possibilityRead from '../../generatedReports/readLatestOwnedPossibility';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { ensureConversationArtifactSchema } from '../../storage/conversationArtifactSchemaAdmission';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { overviewHealthSummaryFixture } from './overviewHealthSummaryFixture';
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

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

const possibilityError = '저장한 질병 가능성 보고서를 불러오지 못했어요.';
const summaryError = '결과를 준비하지 못했어요.';
// Synthetic stand-in for conversation, tool-call and import persistence.
const unrelatedWrites = 20;

function routeOwnership() {
  let current = true;
  const listeners = new Set<() => void>();
  return {
    ownership: {
      isCurrent: () => current,
      isRetained: () => true,
      subscribe(listener: () => void) {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
    cover(next: boolean) {
      current = !next;
      listeners.forEach(listener => listener());
    },
  };
}

test.each(['unrelated writes', 'covered route store change'] as const)(
  'a displayed saved Possibility stays readable through %s',
  async mode => {
    const f = await healthContextFixture();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    installProtection();
    const { newStore, Screen, database } = await openFixture(f);
    const { send, generate } = stockSender(f);
    const prior = newStore();
    const cold = newStore();
    const reads = jest.spyOn(possibilityRead, 'readLatestOwnedPossibility');
    let unmount: (() => Promise<void>) | undefined;
    try {
      await prior.attachExisting('selected', 0, now);
      ({ unmount } = await render(<Screen store={prior} send={send} />));
      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      expect(await screen.findByText(answer.observations)).toBeVisible();
      await unmount();
      await database.execute('CREATE TABLE synthetic_unrelated (v INTEGER)');
      await cold.attachExisting('selected', 0, now);
      const route = routeOwnership();
      ({ unmount } = await render(
        <Screen
          store={cold}
          send={send}
          ownership={route.ownership as never}
        />,
      ));
      expect(await screen.findByText(answer.observations)).toBeVisible();
      reads.mockClear();
      if (mode === 'unrelated writes') {
        const started = performance.now();
        for (let value = 0; value < unrelatedWrites; value++)
          await act(async () => {
            await database.transaction(async tx => {
              await tx.execute('INSERT INTO synthetic_unrelated VALUES (?)', [
                value,
              ]);
            });
          });
        console.info(
          `Possibility: ${unrelatedWrites} writes in ` +
            `${(performance.now() - started).toFixed(0)} ms, ` +
            `${reads.mock.calls.length} re-reads`,
        );
      } else {
        // Another tab covers At a Glance while the conversation store changes.
        await act(async () => {
          route.cover(true);
          cold.setDraft(cold.getSnapshot().activeId, 'synthetic draft');
        });
        await act(async () => route.cover(false));
      }
      expect(screen.getByText(answer.observations)).toBeVisible();
      expect(screen.queryByText(possibilityError)).toBeNull();
      // Committed writes are not a display signal: no re-read.
      expect(reads).not.toHaveBeenCalled();
      expect(generate).toHaveBeenCalledTimes(1);
    } finally {
      reads.mockRestore();
      await unmount?.();
      prior.dispose();
      cold.dispose();
      AppState.currentState = previous;
      f.close();
    }
  },
);

function Summary(props: OverviewHealthSummaryOwner) {
  return <View>{useOverviewHealthSummaryArtifact(props)}</View>;
}

test('a displayed saved Summary stays readable through unrelated writes', async () => {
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
  const openStorage = jest.fn(async () => storage);
  const options = f.services.conversationSessionOptions!;
  const original = createConversationSessions(options());
  const cold = createConversationSessions(options());
  const props = {
    active: true,
    services: f.services,
    openStorage,
    onOpenSource: jest.fn(),
    onLinkError: jest.fn(),
  };
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    await original.synchronizeModel();
    view = await render(<Summary {...props} store={original} />);
    const create = 'overview-artifact-health-summary-create';
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
    expect(await screen.findByTestId('health-summary-card')).toBeVisible();
    const lease = original.savedReportLease(original.getSnapshot().activeId)!;
    await view.unmount();
    await database.execute('CREATE TABLE synthetic_unrelated (v INTEGER)');
    await cold.attachExisting(lease.id, lease.version, now);
    view = await render(<Summary {...props} store={cold} />);
    expect(await screen.findByTestId('health-summary-card')).toBeVisible();
    openStorage.mockClear();
    const started = performance.now();
    for (let value = 0; value < unrelatedWrites; value++)
      await act(async () => {
        await database.transaction(async tx => {
          await tx.execute('INSERT INTO synthetic_unrelated VALUES (?)', [
            value,
          ]);
        });
      });
    console.info(
      `Summary: ${unrelatedWrites} writes in ` +
        `${(performance.now() - started).toFixed(0)} ms, ` +
        `${openStorage.mock.calls.length} storage opens`,
    );
    expect(screen.getByTestId('health-summary-card')).toBeVisible();
    expect(screen.queryByText(summaryError)).toBeNull();
    expect(openStorage).not.toHaveBeenCalled();
    expect(f.synthesize).toHaveBeenCalledTimes(1);
  } finally {
    await view?.unmount();
    original.dispose();
    cold.dispose();
    AppState.currentState = previous;
    f.close();
  }
});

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
      const turnId = await storage.newestSummaryId!(lease);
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
