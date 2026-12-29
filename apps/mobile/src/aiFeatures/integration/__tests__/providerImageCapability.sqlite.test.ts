import {
  bindImageInputPort,
  InMemoryFakeLanguageModelProvider,
  type ImageInputRequest,
  type ImageInputSupport,
} from '@orot/model-runtime';
import { readMeal } from '@orot/storage';
import { createDietMenuAnalysisPorts } from '../../../diet/dietMenuAnalysisPorts';
import { MEAL_MENU_RECOGNITION_PROMPT } from '../../../diet/mealMenuRecognitionResponse';
import {
  cleanJpeg,
  lookupFixture,
  consentTo,
} from '../../../diet/testSupport/mealMenuRecognitionTestSupport';
import { observeConversationGraph } from '../../../ragConversation/testSupport/observeConversationGraph';
import { readySelection } from '../selectedAiProviderResolution';
import { createConversationPhotoImageSend } from '../sendConversationPhotoImage';
import { setupPhotoSend } from '../testSupport/directPhotoSendFixture';

afterEach(() => jest.restoreAllMocks());

const modelId = 'synthetic-image-model';
const recipient = 'Synthetic image recipient';

// Exercise the existing image consumer with an adapter known only to this test.
// Its separate permission cannot be reused for a raw conversation attachment.
test.each([
  ['supported', 'consent_required'],
  ['model-unsupported', 'unsupported'],
  ['unavailable', 'unavailable'],
  ['unbound', 'unsupported'],
  ['different model', 'unsupported'],
  ['different destination', 'unsupported'],
] as const)(
  'an image port is capability evidence only (%s)',
  async (condition, expected) => {
    const provider = new InMemoryFakeLanguageModelProvider({
      id: 'synthetic-image-provider',
      capabilities: { inputTypes: ['text', 'image'], processing: 'remote' },
    });
    const generate = jest.spyOn(provider, 'generate');
    const stream = jest.spyOn(provider, 'stream');
    const send = jest.fn(async (_request: ImageInputRequest) => '김치찌개');
    const selected = readySelection({ providerId: provider.id, modelId }, [
      {
        modelId,
        provider,
        displayName: 'Synthetic image model',
        recipient,
        privacyBoundary: 'selected-context-remote',
        availability: { status: 'available' },
      },
    ]);
    if (selected.status !== 'ready') throw new Error(selected.status);
    if (condition !== 'unbound')
      bindImageInputPort(provider, {
        model: condition === 'different model' ? 'other' : modelId,
        destination:
          condition === 'different destination' ? 'on-device' : 'remote',
        support: async (): Promise<ImageInputSupport> =>
          condition === 'unavailable' || condition === 'model-unsupported'
            ? condition
            : 'supported',
        send,
      });

    const f = await lookupFixture();
    try {
      const ports = createDietMenuAnalysisPorts({
        resolveSelected: async () => selected,
        setting: f.setting,
        consent: f.consent,
        store: f.store,
        photos: f.photoSource,
        fence: () => () => true,
        subscribeModel: () => () => undefined,
      });
      await f.addMeal('synthetic');
      const gate = await ports.check('manual');
      expect(gate.status).toBe(expected);
      expect(f.receipts.digests.size).toBe(0);
      expect(send).not.toHaveBeenCalled();
      if (gate.status === 'consent_required') {
        const run = () =>
          ports.run({
            mealIds: ['synthetic'],
            photoInput: gate.input,
            signal: new AbortController().signal,
          });
        await expect(run()).resolves.toMatchObject({ status: 'not_consented' });
        expect(send).not.toHaveBeenCalled();
        expect(
          (await readMeal(f.database, 'synthetic'))?.meal.menuItems,
        ).toEqual([]);
        expect(await consentTo(f.consent, gate.input)).not.toBeNull();
        const trace = observeConversationGraph();
        await expect(run()).resolves.toMatchObject({
          status: 'finished',
          outcomes: [{ status: 'found', sentCount: 1 }],
        });
        trace.expectRoute(
          ['prepare_photos', 'admit', 'analyze'],
          'orot-image-input',
        );
        expect(send).toHaveBeenCalledWith(
          expect.objectContaining({
            text: MEAL_MENU_RECOGNITION_PROMPT,
            jpegBase64s: [cleanJpeg(0)],
          }),
        );
      } else expect(f.photoSource.cleanPhotos).not.toHaveBeenCalled();

      const { input } = setupPhotoSend();
      await expect(
        createConversationPhotoImageSend({ ...input, selected })(),
      ).resolves.toEqual({
        status: 'unsupported',
      });
      expect(input.confirm).not.toHaveBeenCalled();
      const sent = condition === 'supported' ? 1 : 0;
      expect(send).toHaveBeenCalledTimes(sent);
      expect(
        (await readMeal(f.database, 'synthetic'))?.meal.menuItems,
      ).toHaveLength(sent);
      expect(generate).not.toHaveBeenCalled();
      expect(stream).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  },
);
