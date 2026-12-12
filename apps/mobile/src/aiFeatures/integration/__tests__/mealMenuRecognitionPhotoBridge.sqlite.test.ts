import { readMeal } from '@orot/storage';
import { runMealMenuRecognition } from '../../../diet/mealMenuRecognition';
import { recognitionTarget } from '../../../diet/mealMenuRecognitionGate';
import {
  lookupFixture,
  lookupNow,
} from '../../../diet/testSupport/mealMenuRecognitionTestSupport';
import { conversationModelPhotoInput } from '../conversationModelPhotoInput';
import { setupPhotoSend } from '../testSupport/directPhotoSendFixture';

test.each([
  ['skip', 'skipped'],
  ['revoke consent', 'not_consented'],
] as const)(
  '%s during SQLite start never reaches the photo bridge',
  async (interruption, status) => {
    const fixture = await lookupFixture();
    try {
      await fixture.addMeal('a');
      const controller = new AbortController();
      const photo = setupPhotoSend({ modelId: 'gpt-6.2-sol' });
      const photoInput = conversationModelPhotoInput(photo.input.selected);
      if (photoInput.status !== 'supported') throw new Error('unsupported');
      const target = recognitionTarget(photoInput);
      await fixture.consent.grant(target);
      const input = {
        mealIds: ['a'],
        photoInput,
        consent: fixture.consent,
        photos: fixture.photoSource,
        isCurrent: () => true,
        now: () => lookupNow,
      };
      await expect(
        runMealMenuRecognition({
          ...input,
          signal: controller.signal,
          store: {
            ...fixture.store,
            async begin(id, now) {
              const started = await fixture.store.begin(id, now);
              if (interruption === 'skip') controller.abort();
              else await fixture.receipts.clear();
              return started;
            },
          },
        }),
      ).resolves.toEqual({ status, outcomes: [] });
      expect(photo.startPhotoResponse).not.toHaveBeenCalled();
      const saved = await readMeal(fixture.database, 'a');
      expect(saved?.menuRecognition).toBeNull();
      expect(saved?.meal.menuItems).toEqual([]);

      await fixture.consent.grant(target);
      await expect(
        runMealMenuRecognition({
          ...input,
          signal: new AbortController().signal,
          store: fixture.store,
        }),
      ).resolves.toMatchObject({
        status: 'finished',
        outcomes: [{ mealId: 'a', status: 'found', added: 1 }],
      });
      expect(photo.startPhotoResponse).toHaveBeenCalledTimes(1);
    } finally {
      fixture.close();
    }
  },
);
