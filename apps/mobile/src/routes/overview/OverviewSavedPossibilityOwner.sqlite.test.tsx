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
import { readConversationReportEvidence } from '../../generatedReports/conversationReportEvidence';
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

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));

const legacyObservation = 'Synthetic older-format observation.';
const empty = '아직 이 대화에 저장된 질병 가능성 보고서가 없어요.';
const modes = [
  'strict',
  'overview receipt',
  'latest legacy',
  'latest receipt',
  'catalog only',
  'catalog removed',
  'true empty',
  'unrelated owner',
  'revoked source',
  'revoked legacy source',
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
        mode === 'catalog removed' ||
        mode === 'revoked legacy source';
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
      if (mode === 'latest legacy' || mode === 'latest receipt') {
        const {
          items: [typed],
        } = await first.storage.list('selected');
        const original = typed && (await first.storage.read(typed.id));
        if (!original?.possibilityOriginal)
          throw new Error('Expected a committed typed fixture.');
        const identity = {
          id: 'synthetic-legacy-possibility',
          sessionId: chosen,
          sessionVersion: 0,
          question: original.question,
          createdAt: new Date(
            Date.parse(original.createdAt) +
              (mode === 'latest legacy' ? 1000 : -1000),
          ).toISOString(),
        };
        await first.storage.startRequest(identity);
        await first.storage.append({
          ...original,
          ...identity,
          possibilityOriginal: undefined,
          initialResponse: undefined,
          answer: original.answer.replace(
            answer.observations,
            legacyObservation,
          ),
        });
        expect(await first.storage.read(identity.id)).toMatchObject({
          createdAt: identity.createdAt,
          answer: expect.stringContaining(legacyObservation),
        });
        expect((await first.storage.list(chosen)).items).toHaveLength(2);
      }
      if (chosen === 'unrelated')
        await first.storage.createSession(
          chosen,
          await first.storage.currentGeneration(),
        );
      if (mode === 'catalog removed') {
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
        expect(await first.storage.read(catalogRow!.id)).not.toBeNull();
      }
      if (mode === 'revoked source' || mode === 'revoked legacy source')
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
          const catalog = await readConversationReportEvidence(
            cold.database,
            row!,
            new AbortController().signal,
          );
          expect(
            catalog?.conversationPossibility?.sections[0]?.content.trim(),
          ).toBe(answer.observations);
          expect(catalog?.conversationSources?.target).toMatchObject({
            sessionId: chosen,
            sessionVersion: 0,
            turnId: row!.id,
            createdAt: row!.createdAt,
          });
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
      ({ unmount } = await render(<Home />));
      if (
        mode === 'strict' ||
        mode === 'overview receipt' ||
        mode === 'catalog only' ||
        mode === 'latest legacy' ||
        mode === 'latest receipt'
      ) {
        const expected =
          mode === 'latest legacy' ? legacyObservation : answer.observations;
        const unexpected =
          mode === 'latest legacy' ? answer.observations : legacyObservation;
        expect(await screen.findByText(expected)).toBeVisible();
        expect(screen.queryByText(unexpected)).toBeNull();
        expect(screen.queryByText(empty)).toBeNull();
        await act(() => {
          currentDatabase = {} as typeof cold.database;
          protection.protect(false);
        });
        expect(screen.queryByText(expected)).toBeNull();
      } else {
        if (mode === 'revoked source' || mode === 'revoked legacy source') {
          // A privacy/tombstone outcome may settle to absence or error, never to a report.
          await screen.findByText(
            /저장된 질병 가능성 보고서가 없어요|질병 가능성 보고서를 불러오지 못했어요/,
          );
        } else {
          await screen.findByText(empty);
        }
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
