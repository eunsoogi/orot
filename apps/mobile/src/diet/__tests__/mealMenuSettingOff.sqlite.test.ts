import { rowsOf } from '../../../test-support/rowsOf';
import { createDietMenuAnalysisPorts } from '../dietMenuAnalysisPorts';
import {
  cleanJpeg,
  consentTo,
  lookupFixture,
} from '../testSupport/mealMenuRecognitionTestSupport';
import { mealPhotoAdapters } from '../testSupport/mealPhotoAdapters';

/** Turning automatic analysis off reaches a run whose photos are still being prepared. */
let f: Awaited<ReturnType<typeof lookupFixture>>;
beforeEach(async () => {
  f = await lookupFixture();
  await f.addMeal('meal', { photos: 7 });
});
afterEach(() => f.close());

async function runWith(
  adapterName: string,
  trigger: 'registration' | 'manual' | undefined,
  off: 'before the run' | 'before the first request' | 'between requests',
) {
  const adapter = mealPhotoAdapters[adapterName]!();
  const ports = createDietMenuAnalysisPorts({
    resolveSelected: async () => adapter.selected,
    setting: f.setting,
    consent: f.consent,
    store: f.store,
    photos: f.photoSource,
    fence: () => () => true,
    subscribeModel: () => () => undefined,
  });
  const gate = await ports.check('manual');
  if (!('input' in gate)) throw new Error(gate.status);
  await consentTo(f.consent, gate.input);
  if (off === 'before the run') await ports.setAutomatic(false);
  const at = off === 'before the first request' ? 1 : 2;
  f.photoSource.cleanPhotos.mockImplementation(async ids => {
    if (f.photoSource.cleanPhotos.mock.calls.length === at)
      await ports.setAutomatic(false);
    return ids.map((_, index) => cleanJpeg(index));
  });
  const { status } = await ports.run({
    mealIds: ['meal'],
    trigger,
    photoInput: gate.input,
    signal: new AbortController().signal,
  });
  return { status, requests: adapter.submitted().length };
}

const names = Object.keys(mealPhotoAdapters);
const triggers = ['registration', 'manual', undefined] as const;
describe.each(names)('%s', name => {
  test.each(rowsOf(names, name, triggers))(
    'turned off before the first request of a %s run: nothing is sent',
    async trigger => {
      expect(await runWith(name, trigger, 'before the first request')).toEqual({
        status: 'not_consented',
        requests: 0,
      });
    },
  );

  test('turned off between requests: the next one is not sent', async () => {
    expect(await runWith(name, 'registration', 'between requests')).toEqual({
      status: 'not_consented',
      requests: 1,
    });
  });
});

test('off from the start stops a registration but not the detail button', async () => {
  const [name] = Object.keys(mealPhotoAdapters);
  expect(await runWith(name!, 'registration', 'before the run')).toEqual({
    status: 'not_consented',
    requests: 0,
  });
  expect(await runWith(name!, 'manual', 'before the run')).toEqual({
    status: 'finished',
    requests: 3,
  });
});
