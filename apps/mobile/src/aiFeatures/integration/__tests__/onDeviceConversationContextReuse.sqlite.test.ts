import '../testSupport/remoteConversationKeychain';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { KeychainProviderSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import {
  checkpointCount,
  withPromptCheckpointFile,
} from '../../../storage/testSupport/promptCheckpointSessions';
import {
  compact,
  conversation,
  longSession,
  modelId,
  onDeviceModel,
  question,
  summaryInputs,
} from '../testSupport/onDeviceConversationFixture';

/**
 * On-device conversation summaries are bound to their model route and the
 * turns they cover: a changed window, a deleted turn, a switch away and back,
 * or a cancelled request never leaves a reusable summary behind.
 */
afterEach(() => jest.restoreAllMocks());

test('a deleted covered turn, or a different model window, never reuses the old summary', async () => {
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 20);
    try {
      await compact(onDeviceModel(5300), first);

      // A changed window is another model route: start over.
      const larger = onDeviceModel(5600);
      const other = conversation(larger, first);
      await other.send();
      expect(larger.generate).toHaveBeenCalled();
      expect(summaryInputs(larger)[0]!.previousSummary).toBeUndefined();

      // Deleting a covered turn invalidates the summary: start over without it.
      await first.fixture.database.execute(
        'DELETE FROM conversation_artifacts WHERE id=?',
        ['turn-2'],
      );
      const model = onDeviceModel(5300);
      const live = conversation(model, first);
      await live.send();
      const [restart] = summaryInputs(model);
      expect(restart!.previousSummary).toBeUndefined();
      expect(restart!.turns[0]!.question).toBe(question(1));
      expect(restart!.turns.map(t => t.question)).not.toContain(question(2));
      for (const seen of live.seen)
        expect(seen.turns).not.toContain(question(2));
    } finally {
      first.fixture.close();
    }
  });
});

test('switching away from the on-device model and back does not revive its summary', async () => {
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 20);
    try {
      const store = new KeychainProviderSelectionStore();
      await store.save({ providerId: APPLE_PROVIDER_ID, modelId });
      await compact(onDeviceModel(5300), first, store);
      await store.save({
        providerId: 'chatgpt-plan:synthetic:model',
        modelId: 'model',
      });
      await store.save({ providerId: APPLE_PROVIDER_ID, modelId });
      const model = onDeviceModel(5300);
      const live = conversation(model, first, store);
      await live.send();
      expect(model.generate).toHaveBeenCalled();
      expect(summaryInputs(model)[0]!.previousSummary).toBeUndefined();
    } finally {
      first.fixture.close();
    }
  });
});

test('cancelling during the on-device summary sends nothing and saves no checkpoint', async () => {
  await withPromptCheckpointFile(async path => {
    const first = await longSession(path, 20);
    try {
      const model = onDeviceModel(5300);
      const controller = new AbortController();
      model.interrupt(() => controller.abort());
      const live = conversation(model, first);
      const outcome = await live.send(controller.signal);
      expect(outcome).toMatchObject({ status: 'failure', kind: 'cancelled' });
      expect(live.seen).toHaveLength(0);
      expect(await checkpointCount(first.fixture.database)).toBe(0);
    } finally {
      first.fixture.close();
    }
  });
});
