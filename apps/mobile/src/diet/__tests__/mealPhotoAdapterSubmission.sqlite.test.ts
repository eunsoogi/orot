import { readMeal } from '@orot/storage';
import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';
import {
  setupPhotoSend,
  syntheticDirectJPEG,
} from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import type { ApiHttpResponse } from '../../providers/apiKey/apiKeyProviderTypes';
import { photoSelection } from '../../providers/apiKey/testSupport/apiKeyPhotoSelection';
import { appleImageInputFixture } from '../../providers/apple/testSupport/appleImageInputFixture';
import { createDietMenuAnalysisPorts } from '../dietMenuAnalysisPorts';
import { MEAL_MENU_RECOGNITION_PROMPT } from '../mealMenuRecognitionResponse';
import { lookupFixture } from '../testSupport/mealMenuRecognitionTestSupport';

/**
 * Every eligible adapter receives the same Diet feature request through the one
 * shared entry path (gate, consent, LangGraph steps, LangChain image model). Each
 * case proves the synthetic photo bytes and the fixed instruction reached that
 * adapter's own transport boundary, and that nothing reached it before consent,
 * after cancellation or after a selection change.
 */
interface Adapter {
  readonly selected: Extract<SelectedAiResolution, { status: 'ready' }>;
  /** Photos and instruction recorded at the adapter's transport boundary. */
  readonly submitted: () => { photos: string[]; text: string }[];
}

const reply = (text: string): Record<string, ApiHttpResponse> => ({
  'anthropic-api': {
    status: 200,
    json: {
      type: 'message',
      stop_reason: 'end_turn',
      content: [{ type: 'text', text }],
    },
  },
  'gemini-api': {
    status: 200,
    json: {
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }],
    },
  },
});

function apiAdapter(id: 'anthropic-api' | 'gemini-api'): Adapter {
  const ok = reply('김치찌개')[id]!;
  const { http, selected } = photoSelection(id, ok, true);
  return {
    selected,
    submitted: () =>
      http.requests.map(request => ({
        photos: request.body?.includes(syntheticDirectJPEG)
          ? [syntheticDirectJPEG]
          : [],
        text: request.body?.includes(
          JSON.stringify(MEAL_MENU_RECOGNITION_PROMPT),
        )
          ? MEAL_MENU_RECOGNITION_PROMPT
          : '',
      })),
  };
}

const adapters: Record<string, () => Adapter> = {
  'ChatGPT Plan': () => {
    const plan = setupPhotoSend({ modelId: 'gpt-6.2-sol' });
    return {
      selected: plan.input.selected,
      submitted: () =>
        plan.startPhotoResponse.mock.calls.map(([, , body]) => {
          const photo = (
            body as { directPhoto: { text: string; jpegBase64: string } }
          ).directPhoto;
          return { photos: [photo.jpegBase64], text: photo.text };
        }),
    };
  },
  'Claude API': () => apiAdapter('anthropic-api'),
  'Gemini API': () => apiAdapter('gemini-api'),
  'Apple on-device': () => {
    const apple = appleImageInputFixture();
    return {
      selected: apple.onDevice,
      submitted: () =>
        apple.requests
          .filter(request => request.route === 'on-device')
          .map(r => ({ photos: [...r.jpegBase64s], text: r.prompt })),
    };
  },
  'Apple Private Cloud Compute': () => {
    const apple = appleImageInputFixture();
    return {
      selected: apple.privateCloud,
      submitted: () =>
        apple.requests
          .filter(request => request.route === 'private-cloud-compute')
          .map(r => ({ photos: [...r.jpegBase64s], text: r.prompt })),
    };
  },
};

type Fixture = Awaited<ReturnType<typeof lookupFixture>>;
let f: Fixture;
beforeEach(async () => {
  f = await lookupFixture();
  f.photoSource.cleanPhotos.mockImplementation(async ids =>
    ids.map(() => syntheticDirectJPEG),
  );
});
afterEach(() => f.close());

function portsFor(adapter: Adapter, current = { value: true }) {
  return createDietMenuAnalysisPorts({
    resolveSelected: async () => adapter.selected,
    setting: f.setting,
    consent: f.consent,
    store: f.store,
    photos: f.photoSource,
    fence: () => () => current.value,
    subscribeModel: () => () => undefined,
  });
}

async function consentedGate(adapter: Adapter, current = { value: true }) {
  const ports = portsFor(adapter, current);
  const asked = await ports.check('manual');
  if (asked.status !== 'consent_required') throw new Error(asked.status);
  expect(await ports.agree(asked.input)).toBe(true);
  const ready = await ports.check('manual');
  if (ready.status !== 'ready') throw new Error(ready.status);
  return { ports, input: ready.input };
}

describe.each(Object.keys(adapters))('meal photo analysis via %s', name => {
  test('sends the synthetic photo and fixed instruction through its own adapter', async () => {
    const adapter = adapters[name]!();
    await f.addMeal('meal-1');
    const asked = await portsFor(adapter).check('manual');
    expect(asked.status).toBe('consent_required');
    if (asked.status !== 'consent_required') return;
    // No transport before consent, even when a run is attempted directly.
    await expect(
      portsFor(adapter).run({
        mealIds: ['meal-1'],
        photoInput: asked.input,
        signal: new AbortController().signal,
      }),
    ).resolves.toMatchObject({ status: 'not_consented' });
    expect(adapter.submitted()).toEqual([]);

    const { ports, input } = await consentedGate(adapter);
    const run = await ports.run({
      mealIds: ['meal-1'],
      photoInput: input,
      signal: new AbortController().signal,
    });
    expect(run).toMatchObject({ status: 'finished' });
    expect(run.outcomes[0]).toMatchObject({ status: 'found', sentCount: 1 });
    expect(adapter.submitted()).toEqual([
      { photos: [syntheticDirectJPEG], text: MEAL_MENU_RECOGNITION_PROMPT },
    ]);
    const stored = await readMeal(f.database, 'meal-1');
    expect(stored?.meal.menuItems.length).toBeGreaterThan(0);
  });

  test('sends nothing after cancellation or a selection change', async () => {
    const adapter = adapters[name]!();
    await f.addMeal('meal-1');
    const current = { value: true };
    const { ports, input } = await consentedGate(adapter, current);
    const cancelled = new AbortController();
    cancelled.abort();
    await expect(
      ports.run({
        mealIds: ['meal-1'],
        photoInput: input,
        signal: cancelled.signal,
      }),
    ).resolves.toMatchObject({ status: 'skipped' });
    current.value = false;
    await expect(
      ports.run({
        mealIds: ['meal-1'],
        photoInput: input,
        signal: new AbortController().signal,
      }),
    ).resolves.toMatchObject({ status: 'skipped' });
    expect(adapter.submitted()).toEqual([]);
    // No persistence before a valid current result.
    const stored = await readMeal(f.database, 'meal-1');
    expect(stored?.meal.menuItems).toEqual([]);
    expect(stored?.menuRecognition).toBeNull();
  });
});

test('a photo model whose app transport is missing is unavailable, not unsupported', async () => {
  const plan = setupPhotoSend({ modelId: 'gpt-6.2-sol', hasTransport: false });
  const gate = await portsFor({
    selected: plan.input.selected,
    submitted: () => [],
  }).check('manual');
  expect(gate).toEqual({ status: 'unavailable' });
  expect(plan.startPhotoResponse).not.toHaveBeenCalled();
  const textOnly = setupPhotoSend({
    modelId: 'gpt-6.2-sol',
    supportsPhoto: false,
  });
  await expect(
    portsFor({ selected: textOnly.input.selected, submitted: () => [] }).check(
      'manual',
    ),
  ).resolves.toEqual({ status: 'unsupported' });
});
