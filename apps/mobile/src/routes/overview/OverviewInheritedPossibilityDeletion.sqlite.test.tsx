import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { seedLinkedCatalogParents } from './testSupport/linkedCatalogPatternFixture';
import { prepareLegacySymptomCollision } from './testSupport/legacySymptomDeletionFixture';
import { listGeneratedReports } from '../../generatedReports/catalog';
import { protectedConversationCatalogRemoval } from '../../generatedReports/protectedConversationCatalogRemoval';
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
import { localData } from '../../aiFeatures/integration/featureServiceFixtures';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

const parentSource = 'synthetic-parent-source';

/** A Possibility report built on an earlier conversation answer is removed
 * with that answer (conversation_parent_* descendants), and the answer with
 * its own sources. An unrelated HealthKit deletion keeps the displayed
 * report without loading or a read; deleting the answer's own source record
 * retracts it. */
test.each([
  'unrelated record',
  'legacy symptom with a colliding record ID',
  'earlier answer source',
  'unrelated catalog report',
  'earlier catalog report',
  'earlier linked pattern',
  'shown catalog report',
] as const)(
  'a Possibility citing an earlier answer handles a committed deletion of an %s',
  async deleted => {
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
      const pattern = deleted === 'earlier linked pattern';
      const catalog = pattern || deleted.endsWith('catalog report');
      await seedLinkedCatalogParents(storage, f.inside, {
        id,
        catalog,
        pattern,
      });
      // The earlier answer cites a synthetic record outside every period.
      const repo = createRecordRepository(database);
      await repo.put('health_observation', {
        ...f.inside,
        id: parentSource,
        effectiveAt: '2012-02-01T00:00:00Z',
      });
      if (!pattern)
        await database.execute(
          "INSERT INTO conversation_artifact_sources VALUES (?, 'health_observation', ?)",
          [id, parentSource],
        );
      const persisted = await storage.read(id);
      if (!persisted) throw new Error('Expected saved parent');
      const revision = fingerprint(persisted);
      const data = {
        ...localData([]).data,
        ...(pattern && {
          repository: createLocalHealthEvidenceRepository(database),
        }),
      };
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
        list.items.find(
          row => row.id !== id && row.id !== 'unrelated-catalog-report',
        )!.id,
      );
      expect(saved?.possibilityOverviewOriginal).toBeDefined();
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
      const collides = deleted === 'legacy symptom with a colliding record ID';
      const removeCollision = collides
        ? await prepareLegacySymptomCollision(repo, parentSource)
        : undefined;
      const start = reads.mock.calls.length;
      states.length = 0;
      if (catalog) {
        const target =
          pattern || deleted === 'earlier catalog report'
            ? id
            : deleted === 'shown catalog report'
              ? saved!.id
              : 'unrelated-catalog-report';
        const row = (
          await listGeneratedReports(database, undefined, true)
        ).find(item => item.id === target);
        if (!row) throw new Error('Missing exact synthetic catalog selection');
        const remover = protectedConversationCatalogRemoval(
          database,
          owner => owner === database,
        );
        const remove = await remover(
          row,
          new AbortController().signal,
          () => true,
        );
        if (!remove) throw new Error('Exact catalog authority unavailable');
        await act(async () => expect(await remove()).toBe(true));
        expect(await storage.read(target)).toBeNull();
      } else if (removeCollision) {
        await act(removeCollision);
      } else {
        await act(async () => {
          await commitHealthKitChanges(repo, async w =>
            Number(await w.delete('health_observation', oid)),
          );
        });
      }
      if (deleted === 'earlier catalog report') {
        await waitFor(() =>
          expect(screen.getByText('Synthetic preceding answer')).toBeVisible(),
        );
        return;
      }
      if (deleted === 'shown catalog report') {
        await waitFor(() =>
          expect(screen.queryByText(answer.observations)).toBeNull(),
        );
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.queryByTestId('overview-possibility-reload')).toBeNull();
        return;
      }
      if (
        pattern ||
        deleted === 'earlier answer source' ||
        deleted === 'earlier catalog report'
      ) {
        expect(await storage.read(id)).toBeNull();
        expect(await storage.read(saved!.id)).toBeNull();
        expect(reads.mock.calls.length).toBeGreaterThan(start);
        await waitFor(() =>
          expect(screen.queryByText(answer.observations)).toBeNull(),
        );
        expect(
          await screen.findByText(
            pattern
              ? '연결된 자료가 삭제되어 이 결과를 더 이상 표시하지 않아요.'
              : '저장한 질병 가능성 보고서를 불러오지 못했어요.',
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
