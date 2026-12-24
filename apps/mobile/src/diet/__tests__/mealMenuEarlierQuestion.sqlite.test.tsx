import '../../../test-support/mocks/navigationLeaveRegistration';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { createInferenceConsentStorage } from '../../storage/inferenceConsentStorage';
import { DietMenuAnalysisRoute } from '../DietMenuAnalysisRoute';
import { createDietMenuAnalysisPorts } from '../dietMenuAnalysisPorts';
import { openSavedMeal } from '../dietMenuAnalysisStart';
import { announceMealsSaved } from '../dietPrompts';
import { mealIdsFor } from '../dietRegistration';
import { createDietRepository } from '../dietRepository';
import { createDietSession } from '../dietSession';
import { MealReviewRoute } from '../MealReviewRoute';
import { createMealMenuAutoAnalysisStore } from '../mealMenuAutoAnalysisSetting';
import {
  createMealMenuRecognitionConsent,
  mealMenuRecognitionConsentScope,
} from '../mealMenuRecognitionConsent';
import { suggestMealDrafts } from '../mealRegistration';
import { DietProviders } from '../testSupport/dietScreenSupport';
import { fakeNative, preparedPhoto } from '../testSupport/dietTestSupport';
import {
  lookupFixture,
  sha256,
} from '../testSupport/mealMenuRecognitionTestSupport';
import {
  mealPhotoAdapters,
  type MealPhotoAdapter,
} from '../testSupport/mealPhotoAdapters';

jest.mock('../dietPrompts', () => ({
  announceMealsSaved: jest.fn(async () => undefined),
}));

/**
 * The one exception to "registration never opens the consent step": a person who agreed
 * under the earlier text is asked about the changed text once, over the stored agreement.
 */
let f: Awaited<ReturnType<typeof lookupFixture>>;
beforeEach(async () => {
  jest.mocked(announceMealsSaved).mockClear();
  f = await lookupFixture();
});
afterEach(() => f.close());

/** A fresh start of the app: only the database is kept. */
function launch(adapter: MealPhotoAdapter, earlierText = false) {
  return createDietMenuAnalysisPorts({
    resolveSelected: async () => adapter.selected,
    setting: createMealMenuAutoAnalysisStore(f.database),
    consent: createMealMenuRecognitionConsent({
      receipts: createInferenceConsentStorage(f.database),
      digest: sha256,
      ...(earlierText
        ? {
            scope: {
              ...mealMenuRecognitionConsentScope,
              policyVersion: 'clean-meal-photos-names-only-v1',
            } as const,
          }
        : {}),
    }),
    store: f.store,
    photos: f.photoSource,
    fence: () => () => true,
    subscribeModel: () => () => undefined,
  });
}

async function agreedEarlier(adapter: MealPhotoAdapter) {
  const ports = launch(adapter, true);
  const gate = await ports.check('manual');
  if (!('input' in gate)) throw new Error(gate.status);
  expect(await ports.agree(gate.input)).toBe(true);
}

let digit = 0;
/** Registers through the real screens after a restart; answers the question if it opens. */
async function register(
  adapter: MealPhotoAdapter,
  answer: 'accept' | 'skip' | 'close',
  meals: 1 | 2 = 1,
) {
  const ports = launch(adapter);
  const fake = fakeNative();
  const repository = createDietRepository(async () => f.database, fake.native);
  const session = createDietSession('2026-12-07');
  const actions = {
    push: jest.fn(() => null),
    replace: jest.fn(() => null),
    onBack: jest.fn(async () => true),
    onHome: jest.fn(async () => true),
  };
  const show = (route: 'review' | 'analysis') =>
    render(
      <DietProviders repository={repository} session={session} analysis={ports}>
        {route === 'review' ? (
          <MealReviewRoute actions={actions} />
        ) : (
          <DietMenuAnalysisRoute actions={actions} />
        )}
      </DietProviders>,
    );
  const day = String((digit % 20) + 1).padStart(2, '0');
  const photos = ['03', '10'].slice(0, meals).map(hour => ({
    ...preparedPhoto('a', `2026-11-${day}T${hour}:00:00.000Z`),
    contentHash: `sha256:${String((digit += 1)).padStart(64, '0')}`,
  }));
  for (const photo of photos) fake.files.add(photo.id);
  const drafts = suggestMealDrafts(photos);
  expect(drafts).toHaveLength(meals);
  if (meals === 1) {
    const saved = await repository.saveDrafts(
      drafts,
      mealIdsFor(drafts),
      '2026-12-07T05:00:00.000Z',
    );
    if (saved.status !== 'saved') throw new Error(saved.status);
    await openSavedMeal({
      ports,
      session,
      actions,
      isMounted: () => true,
      mealId: saved.mealIds[0]!,
      notice: null,
    });
  } else {
    session.update({ review: { drafts, registered: 0, failures: [] } });
    await show('review');
    await fireEvent.press(await screen.findByTestId('diet-review-save'));
    await waitFor(() =>
      expect(
        actions.replace.mock.calls.length +
          jest.mocked(announceMealsSaved).mock.calls.length,
      ).toBe(1),
    );
    await screen.unmount();
  }
  if (!session.getState().analysis) return false;
  const before = adapter.submitted().length;
  await show('analysis');
  const asked = screen.queryByTestId('diet-analysis-consent') !== null;
  if (asked) {
    expect(adapter.submitted()).toHaveLength(before);
    if (answer !== 'close')
      await fireEvent.press(
        screen.getByTestId(`diet-analysis-consent-${answer}`),
      );
  }
  if (answer !== 'close')
    await waitFor(() => expect(actions.onBack).toHaveBeenCalled());
  await screen.unmount();
  await waitFor(() => expect(session.getState().analysis).toBeNull());
  return asked;
}

describe.each(Object.keys(mealPhotoAdapters))('%s', name => {
  let adapter: MealPhotoAdapter;
  beforeEach(() => {
    adapter = mealPhotoAdapters[name]!();
  });

  test('agreeing: asked at the first of three registrations, and all are analyzed', async () => {
    await agreedEarlier(adapter);
    expect(await register(adapter, 'accept')).toBe(true);
    expect(adapter.submitted()).toHaveLength(1);
    expect(await register(adapter, 'accept')).toBe(false);
    expect(await register(adapter, 'accept')).toBe(false);
    expect(adapter.submitted()).toHaveLength(3);
  });

  test('declining: asked at the first of three registrations, and nothing is sent', async () => {
    await agreedEarlier(adapter);
    expect(await register(adapter, 'skip')).toBe(true);
    expect(await register(adapter, 'skip')).toBe(false);
    expect(await register(adapter, 'skip')).toBe(false);
    expect(await launch(adapter).automatic()).toBe(false);
    expect(adapter.submitted()).toEqual([]);
  });

  test('several meals are asked about together', async () => {
    await agreedEarlier(adapter);
    expect(await register(adapter, 'accept', 2)).toBe(true);
    expect(adapter.submitted()).toHaveLength(2);
  });
});

const [first, second] = Object.values(mealPhotoAdapters);

test('closing the question without an answer uses it up too', async () => {
  const adapter = first!();
  await agreedEarlier(adapter);
  expect(await register(adapter, 'close')).toBe(true);
  expect(await register(adapter, 'close')).toBe(false);
  expect(await register(adapter, 'close')).toBe(false);
  expect((await launch(adapter).check('manual')).status).toBe(
    'consent_required',
  );
  expect(adapter.submitted()).toEqual([]);
});

test('another model agreed under the earlier text is not asked about again', async () => {
  const other = second!();
  const adapter = first!();
  await agreedEarlier(other);
  await agreedEarlier(adapter);
  expect(await register(adapter, 'accept')).toBe(true);
  expect(await register(other, 'accept')).toBe(false);
  expect(other.submitted()).toEqual([]);
});

test('without an agreement, or with the setting off, registration never asks', async () => {
  const adapter = first!();
  expect(await register(adapter, 'accept')).toBe(false);
  await agreedEarlier(adapter);
  await launch(adapter).decline();
  expect(await register(adapter, 'accept')).toBe(false);
  expect(await register(adapter, 'accept', 2)).toBe(false);
  // A model that was never agreed to keeps the rule of saving without a question.
  await agreedEarlier(adapter);
  expect(await register(second!(), 'accept')).toBe(false);
  expect(adapter.submitted()).toEqual([]);
});
