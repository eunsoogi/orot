import '../testSupport/remoteConversationKeychain';
import { apiKeyProviders } from '../../../providers/apiKey/apiKeyProviderRegistry';
import { KeychainProviderSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import { withPromptSessionConnections } from '../../../storage/testSupport/promptCheckpointSessions';
import {
  syntheticConversation,
  postText,
  connectTextVendor,
  chooseApiModel,
  remoteConversationFixtureModel,
  reply,
} from '../testSupport/remoteConversationHttp';

describe.each(apiKeyProviders.map(vendor => [vendor.id, vendor] as const))(
  '%s checkpoint selection lifetime',
  (_id, vendor) => {
    test.each(['same selection', 'switch back', 'joint replacement', 'clear'])(
      'reopens after %s without an intervening model request',
      async mode => {
        const store = await connectTextVendor(vendor, 640);
        const changed = mode !== 'same selection';
        const saved = (await store.load())!;
        const other = {
          ...saved,
          modelId: remoteConversationFixtureModel(vendor, true),
        };
        await withPromptSessionConnections(
          async (_first, target) => {
            const first = syntheticConversation(target, [
              reply(vendor, 'Previous A'),
              reply(vendor),
            ]);
            expect((await first.send()).status).toBe('answer');
            expect(first.requests).toHaveLength(2);
            if (mode === 'switch back')
              await chooseApiModel(vendor, 640, other.modelId);
            if (mode === 'clear') await store.clear();
            if (mode === 'joint replacement') {
              const witness = await store.replaceOwned(
                saved,
                other,
                store.liveWitness()!,
                () => true,
              );
              expect(witness?.()).toBe(true);
              expect(
                (
                  await store.replaceOwned(other, saved, witness!, () => true)
                )?.(),
              ).toBe(true);
            }
            await chooseApiModel(vendor, 640);
            expect(
              await new KeychainProviderSelectionStore().load(),
            ).toStrictEqual(saved);
          },
          async target => {
            const next = syntheticConversation(target, [
              ...(changed ? [reply(vendor, 'Current A')] : []),
              reply(vendor),
            ]);
            await next.send();
            expect(next.requests.filter(r => postText(r).turns)).toHaveLength(
              changed ? 1 : 0,
            );
            expect(postText(next.requests.at(-1)!).priorDialogueSummary).toBe(
              changed ? 'Current A' : 'Previous A',
            );
            const again = syntheticConversation(target, [reply(vendor)]);
            expect((await again.send()).status).toBe('answer');
            expect(again.requests).toHaveLength(1);
          },
        );
      },
    );
  },
);
