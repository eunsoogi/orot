import { readMeal } from '@orot/storage';
import { runMealMenuRecognition } from '../../../diet/mealMenuRecognition';
import {
  cleanJpeg,
  lookupNow,
} from '../../../diet/testSupport/mealMenuRecognitionTestSupport';
import {
  answerResponsesPhoto,
  menuResponsesTarget,
  mountMenuResponses,
} from '../testSupport/mountedMenuResponses';

test('the Responses menu model receives every photo of a meal once, in bounded requests', async () => {
  const { fixture, bridge, model, consent, check } =
    await mountMenuResponses(true);
  try {
    await fixture.addMeal('meal', { photos: 7 });
    let next = 0;
    fixture.photoSource.cleanPhotos.mockImplementation(async ids =>
      ids.map(() => cleanJpeg(next++)),
    );
    await consent.grant(menuResponsesTarget);
    const gate = await check();
    if (gate.status !== 'ready') throw new Error(gate.status);
    bridge.start.mockImplementation((id: string) =>
      answerResponsesPhoto(id, '된장국'),
    );
    const result = await runMealMenuRecognition({
      mealIds: ['meal'],
      photoInput: gate.input,
      consent,
      photos: fixture.photoSource,
      isCurrent: model.current,
      signal: new AbortController().signal,
      now: () => lookupNow,
      store: fixture.store,
    });
    expect(result.outcomes).toMatchObject([
      { status: 'found', added: 1, usedCount: 7 },
    ]);
    const groups = bridge.start.mock.calls.map(call =>
      [
        ...JSON.stringify(call).matchAll(/data:image\/jpeg;base64,([\w+/=]+)/g),
      ].map(match => match[1]),
    );
    expect(groups.map(group => group.length)).toEqual([3, 3, 1]);
    expect(groups.flat()).toEqual(
      Array.from({ length: 7 }, (_, index) => cleanJpeg(index)),
    );
    const saved = await readMeal(fixture.database, 'meal');
    expect(saved?.meal.menuItems.map(item => item.name)).toEqual(['된장국']);
  } finally {
    fixture.close();
  }
});
