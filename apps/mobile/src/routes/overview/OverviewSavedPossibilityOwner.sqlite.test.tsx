import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  mkdtempSync,
  rmSync,
  join,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { webReference } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { prepareConversationCatalogRemoval } from '../../generatedReports/conversationCatalogExclusions';
import { listGeneratedReports } from '../../generatedReports/catalog';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/localEvidenceTestSupport';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { useOverviewOwnedHealthWidgets } from './OverviewOwnedHealthWidgets';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

import {
  expectLegacyCatalogIdentity,
  legacyObservation,
  seedMixedOverviewPossibilityReports,
} from './testSupport/overviewSavedPossibilityFixtures';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));

const empty =
  '아직 저장된 질병 가능성 보고서가 없어요. 건강 기록을 바탕으로 만들 수 있어요.';
const modes = [
  'strict',
  'overview receipt',
  'latest legacy',
  'latest receipt',
  'catalog only',
  'material deleted',
  'true empty',
  'unrelated owner',
  'in-period source deleted',
  'in-period legacy source deleted',
] as const;

test.each(modes)(
  'stock Overview reports the protected reopened selected owner truth: %s',
  async mode => {
    const dir = mkdtempSync(join(tmpdir(), 'orot-overview-saved-owner-'));
    const path = join(dir, 'evidence.sqlite');
    const seed = await healthContextFixture(undefined, path);
    const phase = AppState.currentState;
    AppState.currentState = 'active';
    const protection = installProtection();
    let seedClosed = false;
    let reopened:
      ReturnType<typeof createHealthEvidenceTestDatabase> | undefined;
    const cleanup: (() => void)[] = [];
    let unmount: (() => Promise<void>) | undefined;
    try {
      const first = await openFixture(seed);
      const onlyCatalog =
        mode === 'catalog only' ||
        mode === 'material deleted' ||
        mode === 'in-period legacy source deleted';
      const { send, generate } = stockSender(
        seed,
        onlyCatalog,
        mode === 'overview receipt' ? [webReference] : [],
      );
      const selected = first.newStore();
      cleanup.push(selected.dispose);
      const chosen = mode === 'unrelated owner' ? 'unrelated' : 'selected';
      if (mode !== 'true empty') {
        await selected.attachExisting('selected', 0, now);
        ({ unmount } = await render(
          <first.Screen store={selected} send={send} />,
        ));
        await fireEvent.press(
          screen.getByTestId('overview-create-possibility'),
        );
        if (onlyCatalog)
          await waitFor(async () => {
            const saved = await first.storage.list('selected');
            expect(saved.items).toHaveLength(1);
          });
        else await screen.findByText(answer.observations);
        await unmount();
        unmount = undefined;
      }
      if (mode === 'latest legacy' || mode === 'latest receipt')
        await seedMixedOverviewPossibilityReports(
          first.storage,
          chosen,
          mode === 'latest legacy',
        );
      if (chosen === 'unrelated')
        await first.storage.createSession(
          chosen,
          await first.storage.currentGeneration(),
        );
      if (mode === 'material deleted') {
        const catalogRow = (await listGeneratedReports(first.database)).find(
          item =>
            item.origin === 'conversation' && item.kind === 'possibilities',
        );
        expect(catalogRow).toBeDefined();
        const remove = await prepareConversationCatalogRemoval(
          first.database,
          catalogRow!,
          {
            current: () => true,
            confirmProtected: async () => true,
          },
        );
        expect(await remove?.()).toBe(true);
        expect(await first.storage.read(catalogRow!.id)).toBeNull();
      }
      if (
        mode === 'in-period source deleted' ||
        mode === 'in-period legacy source deleted'
      )
        await seed.repository.delete('health_observation', seed.inside.id);

      seed.close();
      seedClosed = true;
      reopened = createHealthEvidenceTestDatabase(path);
      const cold = await openFixture({
        ...seed,
        database: reopened.database,
        close: reopened.close,
      });
      let currentDatabase = cold.database;
      jest
        .mocked(openLocalAgentMemoryDatabase)
        .mockResolvedValue(cold.database);
      jest
        .mocked(isCurrentLocalAgentMemoryDatabase)
        .mockImplementation(candidate => candidate === currentDatabase);
      const restored = cold.newStore();
      cleanup.push(restored.dispose);
      await restored.attachExisting(chosen, 0, now);
      expect(
        restored
          .getSnapshot()
          .sessions.find(s => s.id === restored.getSnapshot().activeId)
          ?.messages,
      ).toEqual([]);
      expect(
        restored.savedReportLease(restored.getSnapshot().activeId),
      ).toEqual({
        id: chosen,
        version: 0,
      });
      const retained = await listGeneratedReports(cold.database);
      if (mode === 'catalog only' || mode === 'unrelated owner') {
        const row = retained.find(
          item =>
            item.origin === 'conversation' && item.kind === 'possibilities',
        );
        expect(row).toBeDefined();
        const artifact = await cold.storage.read(row!.id);
        expect(artifact?.sessionId).toBe('selected');
        if (mode === 'catalog only') {
          expect(artifact?.possibilityOriginal).toBeUndefined();
          expect(artifact?.possibilityOverviewOriginal).toBeUndefined();
          expect(artifact?.answer).toContain(answer.observations);
          await expectLegacyCatalogIdentity(cold.database, row!, chosen);
        }
      }
      const owner = {
        active: true,
        isCurrent: () => true,
        store: restored,
        services: { sendRagMessage: send, resolveArchivedCitation: jest.fn() },
        onOpenSource: jest.fn(),
      };
      function Home() {
        return useOverviewOwnedHealthWidgets(owner).possibility;
      }
      const view = await render(<Home />);
      unmount = view.unmount;
      // #3142: deleting a row that only falls inside the cited period keeps
      // the saved report; it is shown, not regenerated. #3150: another
      // (model's) conversation shows the latest saved report too.
      if (
        mode === 'unrelated owner' ||
        mode === 'strict' ||
        mode === 'overview receipt' ||
        mode === 'catalog only' ||
        mode === 'latest legacy' ||
        mode === 'latest receipt' ||
        mode === 'in-period source deleted' ||
        mode === 'in-period legacy source deleted'
      ) {
        const expected =
          mode === 'latest legacy' ? legacyObservation : answer.observations;
        const unexpected =
          mode === 'latest legacy' ? answer.observations : legacyObservation;
        expect(await screen.findByText(expected)).toBeVisible();
        expect(screen.queryByText(unexpected)).toBeNull();
        expect(screen.queryByText(empty)).toBeNull();
        await act(() => {
          protection.protect(false);
        });
        expect(screen.getByText(expected)).toBeVisible();
        currentDatabase = {} as typeof cold.database;
        await view.rerender(<Home />);
        expect(screen.queryByText(expected)).toBeNull();
      } else {
        await screen.findByText(empty);
        expect(screen.queryByText(answer.observations)).toBeNull();
      }
      expect(generate).toHaveBeenCalledTimes(mode === 'true empty' ? 0 : 1);
      expect(owner.onOpenSource).not.toHaveBeenCalled();
    } finally {
      await unmount?.();
      for (const dispose of cleanup) dispose();
      AppState.currentState = phase;
      reopened?.close();
      if (!seedClosed) seed.close();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

// Exercise the stock admission reader with the same native scene contract.
let restoreOverviewScene: (() => void) | undefined;
beforeEach(() => {
  restoreOverviewScene = installOverviewNativeSceneFixture().restore;
});
afterEach(() => restoreOverviewScene?.());
