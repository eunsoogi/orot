import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useOverviewReportLease } from '../../routes/overview/useOverviewReportLease';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { createConversationSessions } from '../conversationSessions';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { openFinalSaveSqlite } from '../../storage/testSupport/finalSaveSqlite';

const createdAt = '2035-01-01T12:00:00Z';
const model = {
  providerId: 'anthropic-api',
  modelId: 'synthetic-selected-model',
};

test.each([
  'switch',
  'aba',
  'retire',
  'stay',
  'before-lease-aba',
  'before-lease-switch',
  'before-lease-covered',
  'before-lease-disconnected',
  'before-lease-stay',
] as const)(
  'a late report selection respects actual navigation: %s',
  async mode => {
    const f = openFinalSaveSqlite(true);
    const outer = new AbortController();
    let store: ReturnType<typeof createConversationSessions> | undefined;
    try {
      await prepareBorrowedDatabase(f.database);
      const storage = createConversationArtifactStorage(f.database);
      const generation = await storage.currentGeneration();
      await storage.createSession('original-owned', generation);
      await storage.createSession('other-owned', generation);
      const version = await storage.activeSessionVersion('original-owned');
      const otherVersion = await storage.activeSessionVersion('other-owned');
      if (version === null || otherVersion === null)
        throw Error('Expected real owner versions');
      const selected = {
        id: 'original-owned',
        version,
        updatedAt: createdAt,
        model,
      };
      const held = Promise.withResolvers<typeof selected>();
      const entered = Promise.withResolvers<AbortSignal>();
      const ordinary = jest.fn(async () => {
        throw Error('ordinary inventory cold');
      });
      store = createConversationSessions({
        continuousSession: ordinary,
        continuousReportSession: async signal => {
          entered.resolve(signal);
          return held.promise;
        },
        restoreSession: async () => [],
        retention: createConversationSessionRetention({
          openStorage: async () => storage,
          createId: () => 'unrelated-should-not-open',
          now: () => createdAt,
        }),
      });
      const first = await store.attachExisting(selected.id, version, createdAt);
      const second = await store.attachExisting(
        'other-owned',
        otherVersion,
        createdAt,
        false,
      );
      const before = store.selectionEpoch(first);
      expect(before).toBeDefined();
      expect(store.getSnapshot().activeId).toBe(first);
      if (mode.startsWith('before-lease-')) {
        await store.synchronizeModel();
        const choice = Promise.withResolvers<typeof model | null>();
        const load = jest
          .spyOn(providerSelectionStore, 'load')
          .mockReturnValue(choice.promise);
        const recover = jest.spyOn(store, 'recoverReportSelection');
        const scene = await renderHook<void, { visible: boolean }>(
          ({ visible }) => useOverviewReportLease(store!, visible, () => true),
          { initialProps: { visible: true } },
        );
        try {
          await waitFor(() => expect(load).toHaveBeenCalledTimes(1));
          if (mode === 'before-lease-covered')
            await scene.rerender({ visible: false });
          await act(async () => {
            if (mode === 'before-lease-aba' || mode === 'before-lease-switch')
              store!.select(second);
            if (mode === 'before-lease-aba') store!.select(first);
            held.resolve(selected);
            choice.resolve(mode === 'before-lease-disconnected' ? null : model);
          });
          expect(recover).toHaveBeenCalledTimes(
            mode === 'before-lease-stay' ? 1 : 0,
          );
          expect(store.getSnapshot().activeId).toBe(
            mode === 'before-lease-switch' ? second : first,
          );
          if (mode === 'before-lease-aba')
            expect(store.selectionEpoch(first)).toBeGreaterThan(before!);
        } finally {
          await scene.unmount();
          load.mockRestore();
          recover.mockRestore();
        }
        return;
      }
      const owner = store.recoverReportSelection(first, outer.signal);
      const transport = await entered.promise;
      if (mode === 'switch' || mode === 'aba') store.select(second);
      if (mode === 'aba') store.select(first);
      if (mode === 'retire') outer.abort();
      held.resolve(
        mode === 'stay' ? selected : { ...selected, version: version + 1 },
      );
      await expect(owner).resolves.toBe(mode === 'stay');
      expect(transport.aborted).toBe(mode !== 'stay');
      expect(store.getSnapshot().activeId).toBe(
        mode === 'switch' ? second : first,
      );
      expect(store.savedReportLease(first)).toEqual({
        id: selected.id,
        version,
      });
      expect(store.savedReportLease(second)).toEqual({
        id: 'other-owned',
        version: otherVersion,
      });
      expect(
        store.getSnapshot().sessions.find(row => row.id === first)
          ?.modelSelectionPending,
      ).toBe(false);
      expect(ordinary).not.toHaveBeenCalled();
      if (mode === 'aba')
        expect(store.selectionEpoch(first)).toBeGreaterThan(before!);
    } finally {
      outer.abort();
      store?.dispose();
      f.close();
    }
  },
);
