import '../../../test-support/mocks/conversationExecution';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { listGeneratedReports } from '../../generatedReports/catalog';
import { protectedConversationCatalogRemoval } from '../../generatedReports/protectedConversationCatalogRemoval';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createConversationArtifactDiscovery } from '../../aiFeatures/integration/conversationArtifactDiscovery';
import { restoreConversationParentSource } from '../../aiFeatures/integration/restoreConversationParentSource';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

registerOverviewNativeSceneFixture();

test('Overview proves the full same-session parent lineage of a display-only Possibility', async () => {
  const f = await healthContextFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  installProtection();
  const { newStore, Screen, storage, database } = await openFixture(f);
  const store = newStore();
  let unmount: (() => Promise<void>) | undefined;
  try {
    await store.attachExisting('selected', 0, now);
    const id = 'synthetic-inherited-parent';
    await storage.append({
      id,
      sessionId: 'selected',
      createdAt: now,
      providerId: 'sample',
      modelId: 'sample',
      status: 'complete',
      question: 'Synthetic preceding question',
      answer: 'Synthetic preceding answer',
      citations: [],
      sources: [],
    });
    const persisted = await storage.read(id);
    if (!persisted) throw new Error('Expected saved parent');
    const revision = fingerprint(persisted);
    const data = localData([]).data;
    const discovery = createConversationArtifactDiscovery({
      database,
      storage,
      registry: f.registry,
      data,
    });
    data.conversationArtifactDiscovery = async () => discovery;
    const parent = await restoreConversationParentSource(
      {
        kind: 'generated_conversation',
        id,
        revision,
        reference: {
          sourceKind: 'generated_artifact',
          sourceId: id,
          sourceRevision: revision,
          evidenceId: id,
          evidenceRevision: revision,
          effectiveTime: null,
          reviewState: 'unreviewed',
          locator: { kind: 'generated_artifact', type: 'conversation_turn' },
        },
      },
      f.registry,
      data,
      new AbortController().signal,
    );
    if (!parent) throw new Error('Expected source-bound parent');
    const { send, generate } = stockSender(f, false, [parent.reference]);
    ({ unmount } = await render(<Screen store={store} send={send} />));
    await fireEvent.press(
      await screen.findByTestId('overview-create-possibility'),
    );
    await screen.findByText(answer.observations);
    const list = await storage.list('selected');
    const saved = await storage.read(list.items.find(row => row.id !== id)!.id);
    expect(saved?.possibilityOverviewOriginal).toBeDefined();
    expect(saved?.possibilityOriginal).toBeUndefined();
    expect(saved?.sources).toContainEqual(
      expect.objectContaining({ id, revision }),
    );
    await act(async () => {
      await database.execute(
        'DELETE FROM conversation_artifacts WHERE id = ?',
        [id],
      );
      // Product deletion paths notify after commit; a committed write
      // alone no longer re-reads the displayed report.
      notifyLocalSourceDeleted();
    });
    // The report was built on the deleted answer. It keeps its saved text and
    // no new report is requested.
    expect(await storage.read(id)).toBeNull();
    expect(screen.getByText(answer.observations)).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(generate).toHaveBeenCalledTimes(1);
  } finally {
    await unmount?.();
    store.dispose();
    AppState.currentState = previous;
    f.close();
  }
});

test('Overview retires the exact generated conversation possibility after catalog deletion', async () => {
  const f = await healthContextFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  installProtection();
  const { newStore, Screen, storage, database } = await openFixture(f);
  const store = newStore();
  let unmount: (() => Promise<void>) | undefined;
  try {
    await store.attachExisting('selected', 0, now);
    const { send, generate } = stockSender(f);
    ({ unmount } = await render(<Screen store={store} send={send} />));
    await fireEvent.press(
      await screen.findByTestId('overview-create-possibility'),
    );
    await screen.findByText(answer.observations);
    const [row] = await listGeneratedReports(database, undefined, true);
    if (!row || row.kind !== 'possibilities')
      throw new Error('Missing synthetic saved possibility');
    const remove = await protectedConversationCatalogRemoval(
      database,
      owner => owner === database,
    )(row, new AbortController().signal, () => true);
    await act(async () => {
      expect(await remove?.()).toBe(true);
    });
    expect(await storage.read(row.id)).toBeNull();
    expect(screen.queryByText(answer.observations)).toBeNull();
    expect(generate).toHaveBeenCalledTimes(1);
  } finally {
    await unmount?.();
    store.dispose();
    AppState.currentState = previous;
    f.close();
  }
});
