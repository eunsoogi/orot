import '../testSupport/mockVisitSaveOwners';
import { screen } from '@testing-library/react-native';
import { readMeal, updateMeal } from '@orot/storage';
import { withDatabasePath } from '../../../../test-support/withMigratedDatabase';
import { regeneratedQuestions } from '../testSupport/visitRegenerationModel';
import { openVisitRegenerationScene } from '../testSupport/visitRegenerationScene';
import {
  earlierResultCount,
  visitRegenerationPhoto,
} from '../testSupport/visitRegenerationRecords';

jest.mock('../../../agent/execution/SettingsConsentReadServices', () => ({
  productionSettingsConsentReadServices: {},
}));
jest.mock('../../../healthEvidence/conversationPhotoAnalysis', () =>
  require('../testSupport/visitConversationReadPorts').describedSentPhotos(),
);
jest.mock('../../../healthEvidence/mealRecordEvidence', () =>
  require('../testSupport/visitConversationReadPorts').grantedMealRecords(),
);
jest.setTimeout(90_000);

type Scene = Awaited<ReturnType<typeof openVisitRegenerationScene>>;
const routes = ['on-device', 'anthropic-api', 'account'] as const;

const withScene = (
  route: (typeof routes)[number],
  run: (scene: Scene) => Promise<void>,
) =>
  withDatabasePath(true, async file => {
    const scene = await openVisitRegenerationScene(route, file);
    try {
      await run(scene);
    } finally {
      await scene.close();
      jest.restoreAllMocks();
    }
  });

/** One generation whose questions cite an earlier result, a meal and a photo. */
async function expectDraft(scene: Scene, tag: string) {
  const { outcome, earlierRead } = await scene.generate(tag);
  expect(outcome).toMatchObject({ status: 'answer' });
  expect(earlierRead).toBe(earlierResultCount);
  const texts = Object.values(regeneratedQuestions(tag));
  for (const text of texts) expect(await screen.findByText(text)).toBeVisible();
  return texts;
}

/** A visit keeps at most five questions, so the first save leaves room. */
const firstSave = () => {
  const { meal, photo } = regeneratedQuestions('');
  return [meal, photo];
};
const between: readonly [string, (scene: Scene) => Promise<unknown>][] = [
  ['without saving', async () => undefined],
  ['after the storage was reopened', scene => scene.reopen()],
  ['after the first questions were saved', scene => scene.save(firstSave())],
  [
    'after saving and reopening',
    async scene => {
      await scene.save(firstSave());
      await scene.reopen();
    },
  ],
];

describe.each(routes)('Visit Questions made again on the %s route', route => {
  test.each(between)(
    'read all earlier results and can be saved %s',
    async (_name, step) => {
      await withScene(route, async scene => {
        await expectDraft(scene, '');
        await step(scene);
        const kept = await scene.saved();
        await expectDraft(scene, ' 다시');
        const texts = await expectDraft(scene, ' 또');
        expect(await scene.saved()).toEqual(kept);
        await scene.save(texts);
        await scene.reopen();
        const saved = await scene.saved();
        expect(saved).toHaveLength(kept.length + texts.length);
        for (const question of kept) expect(saved).toContainEqual(question);
        const [earlier, meal, photo] = texts.map(text =>
          saved.find(question => question.questionText === text),
        );
        expect(earlier?.generatedArtifactSources).toHaveLength(
          earlierResultCount,
        );
        expect(meal?.conversationSources).toMatchObject([
          { kind: 'meal_record' },
        ]);
        expect(photo?.conversationSources).toMatchObject([
          { kind: 'conversation_photo' },
        ]);
        for (const text of texts)
          expect(await screen.findByText(text)).toBeVisible();
      });
    },
  );

  test.each<[string, (scene: Scene) => Promise<unknown>]>([
    [
      'meal',
      async ({ database }) => {
        const { meal } = (await readMeal(database, 'meal-0'))!;
        const [item] = meal.menuItems;
        const menuItems = [{ ...item!, name: '라면' }];
        await updateMeal(database, { ...meal, menuItems });
      },
    ],
    [
      'photo',
      ({ storage }) => storage.deleteSession(visitRegenerationPhoto.session),
    ],
    [
      'health record',
      async scene => {
        const records = scene.records();
        const [observation] = await records.list('health_observation');
        const value = { kind: 'text' as const, text: '5' };
        await records.put('health_observation', { ...observation!, value });
      },
    ],
  ])('are refused when a cited %s changes meanwhile', async (_name, change) => {
    await withScene(route, async scene => {
      await expectDraft(scene, '');
      await scene.save([regeneratedQuestions('').earlier]);
      const kept = await scene.saved();
      expect(kept).toHaveLength(1);
      const changed = jest.fn(() => change(scene));
      const { outcome } = await scene.generate(' 다시', changed);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(outcome).toMatchObject({
        status: 'failure',
        kind: 'stale_evidence',
      });
      expect(await scene.saved()).toEqual(kept);
      expect(screen.getByText(kept[0]!.questionText)).toBeVisible();
      for (const text of Object.values(regeneratedQuestions(' 다시')))
        expect(screen.queryByText(text)).toBeNull();
    });
  });
});
