import { typedGeneratedSave } from '../../aiFeatures/integration/testSupport/typedGeneratedSave';
import {
  apiKeyModels,
  sendWithApiKeyModel,
} from '../testSupport/apiKeyModelSend';
import { generatedSaveDeclarations } from '../../conversationTools/generatedSaveDeclarations';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';

test.each(
  apiKeyModels.flatMap(id =>
    generatedSaveDeclarations.map(({ name }) => [id, name] as const),
  ),
)(
  'the proof the app gives %s saves exactly the stored original: %s',
  async (providerId, tool) => {
    await sendWithApiKeyModel(providerId, async owner => {
      const result = await typedGeneratedSave(tool, providerId, { owner });
      expect(result.outcome).toMatchObject({ status: 'answer' });
      expect(result.saved).toEqual([result.id]);
    });
  },
);

test.each(apiKeyModels)(
  'a replaced key ends the proof of %s, which admits no routing call',
  async providerId => {
    await sendWithApiKeyModel(providerId, async (owner, replaceKey) => {
      expect(owner).toMatchObject({ providerId, savesOnly: true });
      expect(await owner!.recheck(new AbortController().signal)).toBe(true);
      replaceKey();
      expect(owner!.current()).toBe(false);
      expect(await owner!.recheck(new AbortController().signal)).toBe(false);
    });
  },
);

test.each(apiKeyModels)(
  'a changed model choice ends the proof of %s',
  async providerId => {
    await sendWithApiKeyModel(providerId, async owner => {
      expect(owner!.current()).toBe(true);
      await providerSelectionStore.save({ providerId, modelId: 'other' });
      expect(owner!.current()).toBe(false);
    });
  },
);
