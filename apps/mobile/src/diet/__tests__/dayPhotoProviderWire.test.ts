import {
  setupPhotoSend,
  syntheticDirectJPEG,
} from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { resolveFeaturePhotoInput } from '../../aiFeatures/integration/featurePhotoInput';
import { photoSelection } from '../../providers/apiKey/testSupport/apiKeyPhotoSelection';
import { jsonBody } from '../../providers/apiKey/testSupport/syntheticApiHttp';
import { classifyDay } from '../classifyDayPhotos';
import { analyzeMealPhotos } from '../mealMenuRecognitionSend';
import {
  captureMealMenuConsentValidity,
  createMealMenuRecognitionConsent,
  dayPhotoScope,
} from '../mealMenuRecognitionConsent';
import type { DayPhoto } from '../mealPhotoNative';

const body = '{"decisions":["food","other","unsure"]}';
const photos: DayPhoto[] = ['a', 'b', 'c'].map(assetLocalId => ({
  assetLocalId,
  assetAt: '2026-12-16T12:00:00Z',
  jpeg: syntheticDirectJPEG,
  contentHash: 'synthetic-' + assetLocalId,
}));
const live = () => true;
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

function purposes() {
  const digests = new Map<string, string>();
  const allowed = new Set<string>();
  const config = {
    receipts: {
      async has(value: string) {
        return allowed.has(value);
      },
      async save(value: string, current: () => boolean) {
        if (current()) allowed.add(value);
      },
      async clear() {
        allowed.clear();
      },
    },
    digest: async (value: string) => {
      const existing = digests.get(value);
      if (existing) return existing;
      const next = (digests.size + 1).toString(16).padStart(64, '0');
      digests.set(value, next);
      return next;
    },
    credentialEpoch: async () => 'synthetic-current',
  };
  return {
    day: createMealMenuRecognitionConsent({ ...config, scope: dayPhotoScope }),
    menu: createMealMenuRecognitionConsent(config),
  };
}

test.each(['chatgpt', 'anthropic-api', 'gemini-api'] as const)(
  '%s keeps the independent Diet and Menu purposes on existing photo transport',
  async provider => {
    const endpoint = (text: string) =>
      provider === 'chatgpt'
        ? (() => {
            const plan = setupPhotoSend({
              modelId: 'gpt-6.2-sol',
              reply: () => text,
            });
            return {
              selected: plan.input.selected,
              requests: () =>
                plan.startPhotoResponse.mock.calls.map(call => call[2]),
            };
          })()
        : (() => {
            const api = photoSelection(
              provider,
              provider === 'anthropic-api' ? claude(text) : gemini(text),
              true,
              { structured: true },
            );
            return {
              selected: api.selected,
              requests: () => api.http.requests.map(jsonBody),
            };
          })();
    const forDay = endpoint(body);
    const forMenu = endpoint('된장국');
    const agreed = purposes();
    const day = await resolveFeaturePhotoInput(forDay.selected);
    const menu = await resolveFeaturePhotoInput(forMenu.selected);
    if (day.status !== 'supported' || menu.status !== 'supported')
      throw new Error('Fixtures must use existing authenticated routes.');
    const signal = new AbortController().signal;
    const runDay = () =>
      classifyDay(
        photos,
        day,
        signal,
        () => {},
        async () => day,
        agreed.day,
      );
    const runMenu = () =>
      analyzeMealPhotos(
        { photoInput: menu, consent: agreed.menu, isCurrent: live },
        { live, consentValid: captureMealMenuConsentValidity() },
        signal,
        async () => [syntheticDirectJPEG],
      );
    await agreed.day.grant({ ...day, recipient: 'Other recipient' });
    expect((await runDay()).results.size).toBe(0);
    expect(forDay.requests()).toHaveLength(0);
    await agreed.day.grant(day);
    expect(await runMenu()).toBe('not_consented');
    expect(forMenu.requests()).toHaveLength(0);
    // The two fixtures share one synthetic provider/model/recipient, never the purpose.
    const result = await runDay();
    expect([...result.results]).toEqual([
      ['a', 'food'],
      ['b', 'other'],
      ['c', 'unsure'],
    ]);
    await agreed.menu.grant(menu);
    expect(await runMenu()).toEqual({ status: 'text', text: '된장국' });
    expect(forDay.requests()).toHaveLength(1);
    expect(forMenu.requests()).toHaveLength(1);
    const closed = {
      type: 'object',
      required: ['decisions'],
      additionalProperties: false,
      properties: {
        decisions: {
          type: 'array',
          items: { type: 'string', enum: ['food', 'other', 'unsure'] },
        },
      },
    };
    if (provider === 'anthropic-api') {
      expect(forDay.requests()[0]).toMatchObject({
        output_config: { format: { type: 'json_schema', schema: closed } },
      });
      expect(forMenu.requests()[0]).not.toHaveProperty('output_config');
    } else if (provider === 'gemini-api') {
      expect(forDay.requests()[0]).toMatchObject({
        generationConfig: {
          responseMimeType: 'application/json',
          responseJsonSchema: closed,
        },
      });
      expect(forMenu.requests()[0]).not.toHaveProperty('generationConfig');
    } else {
      expect(forDay.requests()[0]).toEqual({
        model: day.modelId,
        directPhoto: {
          text: expect.any(String),
          jpegBase64s: photos.map(photo => photo.jpeg),
        },
      });
      expect(forMenu.requests()[0]).toEqual({
        model: menu.modelId,
        directPhoto: {
          text: expect.any(String),
          jpegBase64: syntheticDirectJPEG,
        },
      });
    }
  },
);

test('retiring the exact credential during key lookup cancels before the Gemini wire', async () => {
  let retire = false;
  let begin!: () => void;
  let release!: (key: string) => void;
  const lookupStarted = new Promise<void>(resolve => {
    begin = resolve;
  });
  const key = new Promise<string>(resolve => {
    release = resolve;
  });
  const api = photoSelection('gemini-api', gemini(body), true, {
    requestKey: () => {
      begin();
      return key;
    },
    credentialCurrent: () => !retire,
  });
  const photo = await resolveFeaturePhotoInput(api.selected);
  if (photo.status !== 'supported') throw new Error(photo.status);
  const grants = purposes().day;
  await grants.grant(photo);
  const run = classifyDay(
    photos,
    photo,
    new AbortController().signal,
    () => {},
    async () => photo,
    grants,
  );
  await lookupStarted;
  retire = true;
  release('synthetic-key');
  expect((await run).results.size).toBe(0);
  expect(api.http.requests).toHaveLength(0);
});

test('the ChatGPT Plan feature route never substitutes its actual recipient for the disclosed one', async () => {
  const plan = setupPhotoSend({ modelId: 'gpt-6.2-sol' });
  const resolved = await resolveFeaturePhotoInput({
    ...plan.input.selected,
    recipient: 'Other recipient',
  });
  expect(resolved.status).toBe('unsupported');
  expect(plan.startPhotoResponse).not.toHaveBeenCalled();
});

test('a photo-enabled connection without matching schema support refuses an explicit typed send before bytes', async () => {
  const api = photoSelection('anthropic-api', claude(body));
  const photo = await resolveFeaturePhotoInput(api.selected);
  if (photo.status !== 'supported') throw new Error(photo.status);
  expect(photo.structuredOutput).toBeUndefined();
  await expect(
    photo.send({
      jpegBase64s: [syntheticDirectJPEG],
      prompt: 'synthetic',
      responseFormat: { name: 'synthetic', schema: { type: 'object' } },
      signal: new AbortController().signal,
      isCurrent: live,
    }),
  ).resolves.toEqual({ status: 'failed', reason: 'unavailable' });
  expect(api.http.requests).toHaveLength(0);
});
