import { readMeal } from '@orot/storage';
import {
  setupPhotoSend,
  syntheticDirectJPEG,
} from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { photoSelection } from '../../providers/apiKey/testSupport/apiKeyPhotoSelection';
import { createDietMenuAnalysisPorts } from '../dietMenuAnalysisPorts';
import { MEAL_MENU_RECOGNITION_PROMPT } from '../mealMenuRecognitionResponse';
import {
  mealPhotoAdapters as adapters,
  type MealPhotoAdapter as Adapter,
} from '../testSupport/mealPhotoAdapters';
import {
  consentTo,
  lookupFixture,
} from '../testSupport/mealMenuRecognitionTestSupport';

/**
 * Every eligible adapter receives the same Diet feature request through the one
 * shared entry path (gate, consent, LangGraph steps, LangChain image model). Each
 * case proves the synthetic photo bytes and the fixed instruction reached that
 * adapter's own transport boundary, and that nothing reached it before consent,
 * after cancellation or after a selection change.
 */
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
  if (!('input' in asked)) throw new Error(asked.status);
  await consentTo(f.consent, asked.input);
  const ready = await ports.check('manual');
  if (ready.status !== 'ready') throw new Error(ready.status);
  return { ports, input: ready.input };
}

describe.each(Object.keys(adapters))('meal photo analysis via %s', name => {
  test('sends the synthetic photo and fixed instruction through its own adapter', async () => {
    const adapter = adapters[name]!();
    await f.addMeal('meal-1');
    const asked = await portsFor(adapter).check('manual');
    if (!('input' in asked)) throw new Error(asked.status);
    const leaves = asked.input.destination !== 'on-device';
    expect(asked.status).toBe(leaves ? 'consent_required' : 'ready');
    // No transport before consent, even when a run is attempted directly.
    if (leaves)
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

test.each(['request_too_large', 'invalid_request_error'] as const)(
  'generic photo and stored meal analysis keep unavailable recovery for Claude 413 %s',
  async type => {
    const response = { status: 413, json: { type: 'error', error: { type } } };
    const api = photoSelection('anthropic-api', response, true, {
      later: [response],
    });
    await f.addMeal('meal-1');
    const { ports, input } = await consentedGate({
      selected: api.selected,
      submitted: () => [],
    });
    // Independent generic feature send: preserve the old reason, retain only
    // the closed provider cause, never turn it into a persisted Diet enum.
    await expect(
      input.send({
        jpegBase64s: [syntheticDirectJPEG],
        prompt: MEAL_MENU_RECOGNITION_PROMPT,
        signal: new AbortController().signal,
        isCurrent: () => true,
      }),
    ).resolves.toEqual({
      status: 'failed',
      reason: 'unavailable',
      answered: true,
      ...(type === 'request_too_large'
        ? { providerErrorCode: 'context_limit' }
        : {}),
    });
    expect(api.http.requests).toHaveLength(1);
    const run = await ports.run({
      mealIds: ['meal-1'],
      photoInput: input,
      signal: new AbortController().signal,
    });
    expect(run).toEqual({
      status: 'finished',
      outcomes: [
        {
          mealId: 'meal-1',
          status: 'failed',
          reason: 'unavailable',
          photoCount: 1,
          sentCount: 1,
          usedCount: 0,
        },
      ],
    });
    expect(api.http.requests).toHaveLength(2);
    const stored = await readMeal(f.database, 'meal-1');
    expect(stored?.meal.menuItems).toEqual([]);
    expect(stored?.menuRecognition).toBeNull();
  },
);
