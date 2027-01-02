import '../../../test-support/mocks/conversationExecution';
import { toolCallingBundle } from '../../conversationTools/testSupport/toolCallingModel';
import '../../../test-support/mocks/ownedMemoryDatabase';
import { sourcesOpen } from '../../aiFeatures/integration/testSupport/sourcesOpen';
import { installNativeModule } from '../../../test-support/installNativeModule';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, NativeModules } from 'react-native';
import { captureConversationSources } from '../../aiFeatures/integration/captureConversationSources';
import { createConversationArtifactDiscovery } from '../../aiFeatures/integration/conversationArtifactDiscovery';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { createResearchInputTracker } from '../../aiFeatures/integration/researchInputTracker';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import type { RagConversationObserver } from '../../ragConversation/service';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { entryIntentSender } from '../../ragConversation/entryIntentSender';
import * as secure from '../../storage/secureDatabase';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

const { mkdtempSync, rmSync } = require('node:fs') as {
  mkdtempSync(prefix: string): string;
  rmSync(path: string, options: { recursive: boolean; force: boolean }): void;
};
const { tmpdir } = require('node:os') as { tmpdir(): string };
const { join } = require('node:path') as { join(...parts: string[]): string };

registerOverviewNativeSceneFixture();

test.each(['live', 'reopened'] as const)(
  'the normal composer reads only its %s typed Possibilities original and retires the exact source',
  async mode => {
    const directory = mkdtempSync(join(tmpdir(), 'orot-possibility-tool-'));
    const f = await healthContextFixture(
      undefined,
      join(directory, 'possibility.sqlite'),
    );
    const previousPhase = AppState.currentState;
    const previousNative = NativeModules.ConversationExecutionModule;
    AppState.currentState = 'active';
    const protection = installProtection(true);
    let generation: string | null = '00000000-0000-4000-8000-000000000001';
    const restoreExecution = installNativeModule(
      'ConversationExecutionModule',
      {
        ...previousNative,
        encounterProtectedDataGeneration: async () => generation,
      },
    );
    let dispose: (() => void) | undefined;
    let unmount: (() => Promise<void>) | undefined;
    try {
      // Match the native transaction queue when the displayed card and a
      // newly submitted composer request overlap on this one SQLite owner.
      let transactionTail = Promise.resolve();
      const { newStore, Screen, storage, database } = await openFixture({
        ...f,
        database: {
          ...f.database,
          transaction(operation) {
            const next = transactionTail.then(() =>
              f.database.transaction(operation),
            );
            transactionTail = next.catch(() => {});
            return next;
          },
        },
      });
      const localOpen = jest
        .spyOn(secure, 'openLocalAgentMemoryDatabase')
        .mockResolvedValue(database);
      jest
        .spyOn(secure, 'isCurrentLocalAgentMemoryDatabase')
        .mockImplementation(candidate => candidate === database);
      let store = newStore(true);
      dispose = store.dispose;
      let selected = await store.attachExisting('selected', 0, now);
      const { send, generate } = stockSender(f);
      ({ unmount } = await render(<Screen store={store} send={send} />));
      await fireEvent.press(screen.getByTestId('overview-create-possibility'));
      await screen.findByText(answer.observations);
      await waitFor(() =>
        expect(
          store.getSnapshot().sessions.find(s => s.id === selected)?.busy,
        ).toBe(false),
      );
      const {
        items: [original],
      } = await storage.list('selected');
      if (!original) throw new Error('Missing typed original.');
      await unmount?.();
      unmount = undefined;

      if (mode === 'reopened') {
        store.dispose();
        store = newStore(true);
        dispose = store.dispose;
        selected = await store.attachExisting('selected', 0, now);
        expect(
          store.getSnapshot().sessions.find(row => row.id === selected)
            ?.messages,
        ).toEqual([]);
        ({ unmount } = await render(<Screen store={store} send={send} />));
        await screen.findByText(answer.observations);
        await unmount?.();
        unmount = undefined;
      }
      const data: AiFeatureLocalData = {
        ...localData([]).data,
        readHealthContext: f.read,
        conversationArtifactDiscovery: async registry =>
          createConversationArtifactDiscovery({
            database,
            storage,
            registry,
            data,
          }),
      };
      let ordinary: RagConversationObserver | undefined;
      let operationSignal: AbortSignal | undefined;
      let resolveSend!: () => void;
      const hold = new Promise<void>(resolve => {
        resolveSend = resolve;
      });
      const entered = jest.fn();
      let running: Promise<unknown> | undefined;
      await act(async () => {
        store.setDraft(
          selected,
          'Explain the existing possibilities in Overview',
        );
        running = store.send(
          selected,
          entryIntentSender(
            store,
            selected,
            async (_question, _history, signal, observer) => {
              ordinary = observer;
              operationSignal = signal;
              entered();
              await hold;
              return { status: 'no_evidence' };
            },
            'composer',
          ),
        );
      });
      try {
        await waitFor(() => expect(entered).toHaveBeenCalled());
        expect(ordinary?.inputOrigin).toBe('composer');
        expect(ordinary?.possibilityReceipt?.lease).toMatchObject({
          id: 'selected',
          version: 0,
        });
        expect(ordinary?.possibilityReceipt?.stamp?.artifactId).toBe(
          mode === 'live' ? original.id : undefined,
        );
        if (!operationSignal)
          throw new Error('Missing current composer owner.');
        const signal = operationSignal;
        const tool = toolCallingBundle({
          data,
          registry: f.registry,
          observer: ordinary,
          researchInputs: createResearchInputTracker(f.registry),
          publicSearchSucceeded: false,
          preparationOwner: { operationRunId: 'owned', signal },
        }).tools.find(t => t.id === 'local-conversation-artifacts')!;
        const query = {
          query: 'the displayed possibilities',
          view: 'overview_possibility',
        };
        expect(tool.parseInput(query)).toEqual(query);
        expect(
          tool.parseInput({ ...query, cursor: 'forbidden' }),
        ).toBeUndefined();
        const request = {
          operationRunId: 'owned',
          operationKey: 'possibility',
          allowedScope: { sourceKinds: ['generated_artifact' as const] },
          input: query,
          signal,
          resultLimit: 1,
          maxPayloadBytes: 65_536,
        };
        const search = async () => {
          const result = await tool.search(request);
          if ('status' in result) throw Error('Expected bounded result.');
          return result.items;
        };
        localOpen.mockClear();
        await tool.search({ ...request, operationRunId: 'foreign' });
        await tool.search({
          ...request,
          allowedScope: { sourceKinds: ['personal_record'] },
        });
        expect(localOpen).not.toHaveBeenCalled();
        const items = await search();
        expect(items).toHaveLength(1);
        expect(items[0]?.content).toContain(answer.observations);
        expect(items[0]?.content).not.toContain(f.inside.id);
        expect(generate).toHaveBeenCalledTimes(1);
        const captured = await captureConversationSources(items, f.registry);
        expect(captured.sources).toHaveLength(1);
        expect(captured.sources[0]).toMatchObject({
          kind: 'generated_conversation',
          id: original.id,
        });
        generation = null;
        await act(() => protection.protect(false));
        expect(await sourcesOpen(f.registry, items, signal)).toBe(false);
        generation = '00000000-0000-4000-8000-000000000002';
        await act(() => protection.protect(true));
        expect(await sourcesOpen(f.registry, items, signal)).toBe(false);
        await act(async () => {
          await f.repository.delete('health_observation', f.inside.id);
        });
        expect(await search()).toEqual([]);
      } finally {
        await act(async () => {
          resolveSend();
          await running;
        });
      }
    } finally {
      await unmount?.();
      dispose?.();
      jest.restoreAllMocks();
      restoreExecution();
      AppState.currentState = previousPhase;
      f.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
