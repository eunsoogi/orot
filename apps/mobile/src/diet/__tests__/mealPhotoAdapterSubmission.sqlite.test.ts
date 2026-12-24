import { readMeal } from '@orot/storage';
import {
  setupPhotoSend,
  syntheticDirectJPEG,
} from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { createDietMenuAnalysisPorts } from '../dietMenuAnalysisPorts';
import { MEAL_MENU_RECOGNITION_PROMPT } from '../mealMenuRecognitionResponse';
import {
  mealPhotoAdapters as adapters,
  type MealPhotoAdapter as Adapter,
} from '../testSupport/mealPhotoAdapters';
import { lookupFixture } from '../testSupport/mealMenuRecognitionTestSupport';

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
