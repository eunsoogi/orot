import {
  setupPhotoSend,
  syntheticDirectJPEG,
} from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { resolveFeaturePhotoInput } from '../../aiFeatures/integration/featurePhotoInput';
import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';
import { photoSelection } from '../../providers/apiKey/testSupport/apiKeyPhotoSelection';
import { appleImageInputFixture } from '../../providers/apple/testSupport/appleImageInputFixture';
import { classifyDay } from '../classifyDayPhotos';
import {
  createMealMenuRecognitionConsent,
  dayPhotoScope,
} from '../mealMenuRecognitionConsent';
import { classificationPrompt } from '../dayPhotoReply';
import type { DayPhoto } from '../mealPhotoNative';
import { MEAL_MENU_RECOGNITION_PROMPT } from '../mealMenuRecognitionResponse';
import { conversationImageInstruction } from '../../healthEvidence/conversationImageObservations';
import {
  memoryReceipts,
  sha256,
} from '../testSupport/mealMenuRecognitionTestSupport';

const photos: DayPhoto[] = ['a', 'b', 'c', 'd'].map(assetLocalId => ({
  assetLocalId,
  assetAt: '2026-12-16T12:00:00Z',
  jpeg: syntheticDirectJPEG,
  contentHash: 'synthetic-' + assetLocalId,
}));

const claude = (text: string) => ({
  status: 200,
  json: {
    type: 'message',
    stop_reason: 'end_turn',
    content: [{ type: 'text', text }],
  },
});
const gemini = (text: string) => ({
  status: 200,
  json: {
    candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }],
  },
});

/** Every route that returns free text, given the replies for three photos and for one. */
const routes: Record<
  string,
  (three: string, one: string) => SelectedAiResolution
> = {
  'ChatGPT Plan': (three, one) =>
    setupPhotoSend({
      modelId: 'gpt-6.2-sol',
      reply: images => (images.length === 3 ? three : one),
    }).input.selected,
  'Claude API': (three, one) =>
    photoSelection('anthropic-api', claude(three), true, {
      later: [claude(one)],
    }).selected,
  'Claude API with a schema': (three, one) =>
    photoSelection('anthropic-api', claude(three), true, {
      later: [claude(one)],
      structured: true,
    }).selected,
  'Gemini API': (three, one) =>
    photoSelection('gemini-api', gemini(three), true, { later: [gemini(one)] })
      .selected,
  'Apple on-device': (three, one) => apple(three, one).onDevice,
  'Apple Private Cloud Compute': (three, one) => apple(three, one).privateCloud,
};
const apple = (three: string, one: string) =>
  appleImageInputFixture({
    reply: async request => ({
      text: request.jpegBase64s.length === 3 ? three : one,
    }),
  });

async function classify(selected: SelectedAiResolution) {
  const photo = await resolveFeaturePhotoInput(selected);
  if (photo.status !== 'supported') throw new Error(photo.status);
  const consent = createMealMenuRecognitionConsent({
    receipts: memoryReceipts(),
    digest: sha256,
    scope: dayPhotoScope,
    credentialEpoch: async () => 'synthetic-current',
  });
  await consent.grant(photo);
  return classifyDay(
    photos,
    photo,
    new AbortController().signal,
    () => {},
    async () => photo,
    consent,
    undefined,
    1,
  );
}

describe.each(Object.entries(routes))('%s', (_, route) => {
  test('a described answer reaches the right photos in both batches', async () => {
    const outcome = await classify(
      route(
        '사진을 순서대로 확인했습니다.\n\n{"decisions":["food","other","unsure"]}',
        '```json\n{"decisions":["food"]}\n```\n사진이 선명합니다.',
      ),
    );
    expect(outcome.reason).toBe('complete');
    expect([...outcome.results]).toEqual([
      ['a', 'food'],
      ['b', 'other'],
      ['c', 'unsure'],
      ['d', 'food'],
    ]);
  });

  test('a batch with a missing judgment stays unclassified and the other batch keeps its own', async () => {
    const outcome = await classify(
      route('{"decisions":["food","other"]}', '{"decisions":["food"]}'),
    );
    expect(outcome.reason).toBe('invalidResponse');
    expect([...outcome.results]).toEqual([['d', 'food']]);
  });
});

test('photo prompts ask for their own expected shape, not a common menu or report schema', () => {
  const asksForObject = /JSON (?:객체|object)/iu;
  const asksForArray = /JSON array/iu;
  expect(classificationPrompt(3)).toMatch(asksForObject);
  expect(conversationImageInstruction('possibilities')).toMatch(asksForArray);
  expect(MEAL_MENU_RECOGNITION_PROMPT).not.toMatch(asksForObject);
  expect(MEAL_MENU_RECOGNITION_PROMPT).not.toMatch(asksForArray);
});
