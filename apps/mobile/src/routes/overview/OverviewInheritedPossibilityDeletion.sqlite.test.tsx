import { createRecordRepository } from '@orot/storage';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import * as reader from '../../generatedReports/readLatestOwnedPossibility';
import * as card from './OverviewPossibilityArtifact';
import { useLayoutEffect } from 'react';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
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

jest.mock('../../ragConversation/conversationExecutionNative', () =>
  require('../../../test-support/conversationExecutionNativeMock').conversationExecutionNativeMock(),
);
registerOverviewNativeSceneFixture();

const parentSource = 'synthetic-parent-source';

/** A Possibility report built on an earlier conversation answer is removed
 * with that answer (conversation_parent_* descendants), and the answer with
 * its own sources. An unrelated HealthKit deletion keeps the displayed
 * report without loading or a read; deleting the answer's own source record
 * retracts it. */
test.each(['unrelated record', 'earlier answer source'] as const)(
  'a Possibility citing an earlier answer follows a HealthKit deletion of an %s',
  async deleted => {
    const inherited = true;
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
      // The earlier answer cites a synthetic record outside every period.
      const repo = createRecordRepository(database);
      await repo.put('health_observation', {
        ...f.inside,
        id: parentSource,
        effectiveAt: '2012-02-01T00:00:00Z',
      });
      await database.execute(
        "INSERT INTO conversation_artifact_sources VALUES (?, 'health_observation', ?)",
        [id, parentSource],
      );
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
      const { send, generate } = stockSender(
        f,
        false,
        inherited ? [parent.reference] : [],
      );
      const Original = card.OverviewPossibilityArtifact;
      const states: string[] = [];
      jest
        .spyOn(card, 'OverviewPossibilityArtifact')
        .mockImplementation(function Observed(props) {
          useLayoutEffect(() => {
            states.push(props.artifact.state);
          });
          return <Original {...props} />;
        });
      const reads = jest.spyOn(reader, 'readLatestOwnedPossibility');
      ({ unmount } = await render(<Screen store={store} send={send} />));
      await fireEvent.press(
        await screen.findByTestId('overview-create-possibility'),
      );
      await screen.findByText(answer.observations);
      const list = await storage.list('selected');
      const saved = await storage.read(
        list.items.find(row => row.id !== id)!.id,
      );
      expect(
        inherited
          ? saved?.possibilityOverviewOriginal
          : saved?.possibilityOriginal,
      ).toBeDefined();
      if (inherited)
        expect(saved?.sources).toContainEqual(
          expect.objectContaining({ id, revision }),
        );
      const oid =
        deleted === 'unrelated record'
          ? 'unrelated-outside-period'
          : parentSource;
      if (oid !== parentSource)
        await repo.put('health_observation', {
          ...f.inside,
          id: oid,
          effectiveAt: '2012-01-01T00:00:00Z',
        });
      const start = reads.mock.calls.length;
      states.length = 0;
      await act(async () => {
        await commitHealthKitChanges(repo, async w =>
          Number(await w.delete('health_observation', oid)),
        );
      });
      if (deleted === 'earlier answer source') {
        // Storage removed the answer and the report derived from it.
        expect(await storage.read(id)).toBeNull();
        expect(await storage.read(saved!.id)).toBeNull();
        expect(reads.mock.calls.length).toBeGreaterThan(start);
        await waitFor(() =>
          expect(screen.queryByText(answer.observations)).toBeNull(),
        );
        // A source-bound report whose source went shows the unreadable state.
        expect(
          await screen.findByText(
            '저장한 질병 가능성 보고서를 불러오지 못했어요.',
          ),
        ).toBeVisible();
        return;
      }
      expect(await storage.read(saved!.id)).not.toBeNull();
      expect(screen.getByText(answer.observations)).toBeVisible();
      expect({
        extra: reads.mock.calls.length - start,
        loading: states.includes('loading'),
        error: states.includes('error'),
      }).toEqual({ extra: 0, loading: false, error: false });
      expect(generate).toHaveBeenCalledTimes(1);
    } finally {
      await unmount?.();
      jest.restoreAllMocks();
      store.dispose();
      AppState.currentState = previous;
      f.close();
    }
  },
);
