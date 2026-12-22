import '../../../test-support/mocks/safeArea';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { selectedTextProvider } from '../../providers/testSupport/selectedTextProvider';
import { bindCanonicalEvidenceOwner } from '../../storage/canonicalEvidenceOwner';
import { openFinalSaveSqlite } from '../../storage/testSupport/finalSaveSqlite';
import {
  other,
  ownedPatternScreenFixture,
} from './testSupport/ownedPatternScreenFixture';
import {
  mealQuestion,
  seedMealSleepEvenings,
} from './testSupport/seedMealSleepEvenings';

/** Reads that name one meal, its menu or its photos. The offer needs only the
 * first and last meal time of each day. */
const mealDetail = /meal\.id|payload_json|menu|meal_photos/u;

/** The mounted screen with eight meal and sleep evenings, and its meal SQL. */
async function mountWithMeals(f: ReturnType<typeof ownedPatternScreenFixture>) {
  await seedMealSleepEvenings(f);
  const mealReads: string[] = [];
  f.db.hooks.afterStatement = sql => {
    if (
      sql.trimStart().startsWith('SELECT') &&
      /meal_(entries|photos)\b/u.test(sql)
    )
      mealReads.push(sql);
  };
  const storage = await f.mount('empty');
  return { mealReads, storage };
}

test('changing the period offers meal questions again without reading a meal or asking the model', async () => {
  const f = ownedPatternScreenFixture();
  try {
    const { mealReads, storage } = await mountWithMeals(f);
    for (const weeks of [4, 2, 8]) {
      if (weeks !== 4) {
        mealReads.length = 0;
        await fireEvent.press(
          screen.getByTestId(`health-pattern-period-${weeks}`),
        );
        await other();
      }
      expect(screen.getAllByText(mealQuestion).length).toBeGreaterThan(0);
      const { window } = f.summary.mock.calls.at(-1)![0];
      const days =
        (Date.parse(window.toExclusive) - Date.parse(window.fromInclusive)) /
        86_400_000;
      expect(Math.round(days / 7)).toBe(weeks);
      // The period really read the meal times it offers questions from.
      expect(mealReads.length).toBeGreaterThan(0);
      expect(mealReads.join('\n')).not.toMatch(mealDetail);
    }
    expect(f.launch).not.toHaveBeenCalled();
    expect(f.authorize).not.toHaveBeenCalled();
    expect(f.generate).not.toHaveBeenCalled();
    expect(await storage.listCompletionIdentities()).toEqual([]);
  } finally {
    await f.close();
  }
});

test('a meal question chosen after the owner changed reads no meal and asks no model', async () => {
  const f = ownedPatternScreenFixture();
  const replacement = openFinalSaveSqlite(true);
  try {
    const { mealReads, storage } = await mountWithMeals(f);
    const question = screen.getAllByText(mealQuestion)[0]!;
    mealReads.length = 0;
    bindCanonicalEvidenceOwner(() => replacement.database);
    await fireEvent.press(question);
    await act(async () => {
      await Promise.allSettled(f.launch.mock.results.map(call => call.value));
    });
    expect(mealReads).toEqual([]);
    expect(f.authorize).not.toHaveBeenCalled();
    expect(f.generate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('health-pattern-result')).toBeNull();
    expect(await storage.listCompletionIdentities()).toEqual([]);
  } finally {
    await f.close();
    replacement.close();
  }
});

test('a meal question without consent to a remote model sends nothing to the model and saves nothing', async () => {
  const f = ownedPatternScreenFixture();
  try {
    const { mealReads, storage } = await mountWithMeals(f);
    mealReads.length = 0;
    // Consent covers sending to a remote model; an on-device one sends nothing.
    const { provider } = await f.selectedAi();
    f.selectedAi.mockResolvedValue(selectedTextProvider(provider, true));
    f.authorize.mockResolvedValue('renewal_required');
    await fireEvent.press(screen.getAllByText(mealQuestion)[0]!);
    await waitFor(() => expect(f.launch).toHaveBeenCalledTimes(1));
    const result = await act(async () => f.launch.mock.results[0]!.value);
    expect(result).toEqual({ status: 'denied' });
    // The app compares the meal times on the device before it asks for consent,
    // still without the menu or photos. Nothing leaves without that consent.
    expect(mealReads.join('\n')).not.toMatch(/payload_json|menu|meal_photos/u);
    expect(f.authorize).toHaveBeenCalled();
    expect(f.generate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('health-pattern-result')).toBeNull();
    expect(await storage.listCompletionIdentities()).toEqual([]);
  } finally {
    await f.close();
  }
});
