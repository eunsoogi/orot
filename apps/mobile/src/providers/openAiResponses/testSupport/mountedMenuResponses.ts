import '../../../../test-support/mocks/deviceKeychain';
import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import {
  getGenericPassword,
  setGenericPassword,
} from '../../../storage/deviceKeychain';
import {
  captureMealMenuModel,
  mealMenuClassificationModelStore,
} from '../../../diet/mealMenuClassificationModel';
import { checkMealMenuRecognition } from '../../../diet/mealMenuRecognitionGate';
import { localMealMenuRecognitionConsent } from '../../../diet/mealMenuRecognitionConsent';
import {
  lookupFixture,
  sha256,
} from '../../../diet/testSupport/mealMenuRecognitionTestSupport';
import {
  deliverPacket,
  observeBridge,
} from '../../apiKey/testSupport/httpStreamBridge';

const selection = {
  providerId: 'openai-api-responses',
  modelId: 'gpt-6.2-sol',
};
export const menuResponsesTarget = { ...selection, recipient: 'OpenAI API' };
const voiceRecord = 'com.orot.mobile.voice-settings.v1';
export const menuResponsesRecord = {
  mode: 'local',
  model: 'apple-system-speech',
  apiKey: 'synthetic-key',
  credentialEpoch: '1'.repeat(64),
};
const cache = voiceRecord + '.meal-menu-model-catalog.v1';
const fingerprint = mockNativeModulePerTest('OrotConsentFingerprint');
export const keychainRead = jest.mocked(getGenericPassword);
export const keychainWrite = jest.mocked(setGenericPassword);
let mockReceipts: Awaited<ReturnType<typeof lookupFixture>>['receipts'];
jest.mock('../../../storage/inferenceConsentStorage', () => ({
  inferenceConsentReceipts: {
    has: (digest: string) => mockReceipts.has(digest),
    save: (digest: string, current: () => boolean, more?: readonly string[]) =>
      mockReceipts.save(digest, current, more),
  },
}));
/** The Responses photo model as the app mounts it: a synthetic saved key, a stored
 * catalog and a recorded native stream. No account or network is used. */
export async function mountMenuResponses(connected: boolean) {
  const bridge = observeBridge();
  fingerprint({ sha256 });
  const fixture = await lookupFixture();
  mockReceipts = fixture.receipts;
  const values = new Map<string, { username: string; password: string }>([
    [
      cache,
      {
        username: 'voice-model-catalog-display',
        password: JSON.stringify({
          version: 1,
          epoch: menuResponsesRecord.credentialEpoch,
          ids: [selection.modelId, 'gpt-live-1.1'],
        }),
      },
    ],
  ]);
  if (connected)
    values.set(voiceRecord, {
      username: 'voice-settings',
      password: JSON.stringify(menuResponsesRecord),
    });
  keychainRead.mockImplementation(
    async ({ service }) => (values.get(service ?? '') as never) || false,
  );
  keychainWrite.mockImplementation(
    async (username, password, { service }) => {
      values.set(service ?? '', { username, password });
      return {} as never;
    },
  );
  await mealMenuClassificationModelStore.save(selection);
  await fixture.addMeal('a');
  const model = captureMealMenuModel();
  const consent = localMealMenuRecognitionConsent();
  return {
    fixture,
    bridge,
    model,
    consent,
    check: () =>
      checkMealMenuRecognition({
        resolveSelected: model.resolveSelected,
        trigger: 'manual',
        setting: fixture.setting,
        consent,
      }),
  };
}

/** One complete streamed answer for a started native request. */
export function answerResponsesPhoto(id: string, text: string) {
  deliverPacket(id, { type: 'open' });
  const line = (value: unknown) => 'data: ' + JSON.stringify(value);
  deliverPacket(id, {
    type: 'lines',
    lines: [
      line({ type: 'response.created', response: { id: 'resp_synthetic' } }),
      '',
      line({
        type: 'response.completed',
        response: {
          id: 'resp_synthetic',
          model: selection.modelId,
          status: 'completed',
          output: [
            {
              type: 'message',
              status: 'completed',
              role: 'assistant',
              content: [{ type: 'output_text', text }],
            },
          ],
        },
      }),
      '',
    ],
  });
  deliverPacket(id, { type: 'end' });
}
