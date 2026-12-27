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

test.each([
  ['at once', 0],
  ['after ten minutes each', 600_000],
])(
  'the Responses menu model gets every photo once, answering %s',
  async (_when, delay) => {
    const { fixture, bridge, model, consent, check } =
      await mountMenuResponses(true);
    try {
      jest.useFakeTimers();
      await fixture.addMeal('meal', { photos: 7 });
      let next = 0;
      fixture.photoSource.cleanPhotos.mockImplementation(async ids =>
        ids.map(() => cleanJpeg(next++)),
      );
      await consent.grant(menuResponsesTarget);
      const gate = await check();
      if (gate.status !== 'ready') throw new Error(gate.status);
      bridge.start.mockImplementation((id: string) =>
        setTimeout(() => answerResponsesPhoto(id, '된장국'), delay),
      );
      const running = runMealMenuRecognition({
        mealIds: ['meal'],
        photoInput: gate.input,
        consent,
        photos: fixture.photoSource,
        isCurrent: model.current,
        signal: new AbortController().signal,
        now: () => lookupNow,
        store: fixture.store,
      });
      await jest.advanceTimersByTimeAsync(3 * delay + 1000);
      const result = await running;
      expect(result.outcomes).toMatchObject([
        { status: 'found', added: 1, usedCount: 7 },
      ]);
      const groups = bridge.start.mock.calls.map(call =>
        [
          ...JSON.stringify(call).matchAll(
            /data:image\/jpeg;base64,([\w+/=]+)/g,
          ),
        ].map(match => match[1]),
      );
      expect(groups.map(group => group.length)).toEqual([3, 3, 1]);
      expect(groups.flat()).toEqual(
        Array.from({ length: 7 }, (_, index) => cleanJpeg(index)),
      );
      const saved = await readMeal(fixture.database, 'meal');
      expect(saved?.meal.menuItems.map(item => item.name)).toEqual(['된장국']);
    } finally {
      jest.useRealTimers();
      fixture.close();
    }
  },
);
