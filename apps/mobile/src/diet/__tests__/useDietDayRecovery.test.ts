import type { DietRepository } from '../dietRepository';
import { recoverMealMenuRecognitionOnce } from '../mealMenuRecognitionStore';
import { recoverDietOnce } from '../useDietDay';

jest.mock('../mealMenuRecognitionStore', () => ({
  recoverMealMenuRecognitionOnce: jest.fn(async () => undefined),
}));

const repository = (recover: () => Promise<unknown>) =>
  ({ recover: jest.fn(recover) }) as unknown as DietRepository;

test('launch cleanup also clears an AI menu lookup left running, once per repository', async () => {
  const cleanup = jest.mocked(recoverMealMenuRecognitionOnce);
  const first = repository(async () => undefined);
  await recoverDietOnce(first);
  await recoverDietOnce(first);
  expect(first.recover).toHaveBeenCalledTimes(1);
  expect(cleanup).toHaveBeenCalledTimes(1);
  // A failed diet cleanup still runs the lookup cleanup and never blocks the screen.
  await expect(
    recoverDietOnce(repository(() => Promise.reject(new Error('locked')))),
  ).resolves.toBeUndefined();
  expect(cleanup).toHaveBeenCalledTimes(2);
});
