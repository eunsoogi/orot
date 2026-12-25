import { runRagConversationTurn } from '../../../ragConversation/service';
import { createAiFeatureServices } from '../featureServices';
import {
  apple,
  localData,
  selectionStore,
} from '../testSupport/featureServiceFixtures';

// No model runs: the runner of the answer is replaced.
test('an answer in Conversation knows the window that its model declares', async () => {
  const ragRunner = jest.fn<
    ReturnType<typeof runRagConversationTurn>,
    Parameters<typeof runRagConversationTurn>
  >(async () => ({ status: 'failure', kind: 'unavailable' }));
  const services = createAiFeatureServices(
    { authorize: jest.fn(async () => 'authorized' as const) },
    {
      selectedAi: {
        selectionStore: selectionStore({
          providerId: apple.provider.id,
          modelId: apple.modelId,
        }),
        loadAppleOption: async () => apple,
      },
      loadLocalData: async () => localData([]).data,
      ragRunner,
    },
  );
  await services.sendRagMessage('합성 질문이에요?', [], undefined, {
    inputOrigin: 'composer',
  } as never);
  expect(ragRunner).toHaveBeenCalledTimes(1);
  expect(ragRunner.mock.calls[0]![0].contextWindowTokens).toBe(4096);
});
