import '../../../../test-support/mocks/safeArea';
import '../../../../test-support/mocks/unlockedDevice';
import { screen } from '@testing-library/react-native';
import { t } from '../../../i18n';
import {
  citationPathNames,
  citationPaths,
  openCitationPlaces,
  type CitationPath,
} from '../testSupport/visitCitationPlaces';
import { shownLines, shownSource } from '../testSupport/shownSource';
import {
  addMealsAtSameInstant,
  editMeal,
  mealDeletions,
  mealEditNames,
  mealEdits,
} from '../testSupport/visitMealChanges';
import { pairRows } from '../../../../test-support/pairRows';

const each = <T,>(changes: readonly T[]) =>
  pairRows(citationPathNames, changes);

/** What a press shows on every screen of the path. */
async function pressedOn(
  app: Awaited<ReturnType<typeof openCitationPlaces>>,
  path: CitationPath,
) {
  const shown: Record<string, readonly string[]> = {};
  for (const on of citationPaths[path]) {
    const view = await app.press(path, on);
    const status = shownSource();
    // The first line of an open source is the heading of its section.
    const lines = status === 'content' ? shownLines().slice(1) : [];
    if (status === 'missing')
      expect(screen.getByText(t('aiFeatures.source.missing'))).toBeTruthy();
    shown[on] = [status, ...lines];
    await view.unmount();
  }
  return shown;
}
const onEvery = (path: CitationPath, shown: readonly string[]) =>
  Object.fromEntries(citationPaths[path].map(on => [on, shown]));

/** A kept meal opens as it is now, on every screen of each path. */
test.each(each(mealEditNames))(
  'a meal cited by a %s opens after an edit: %s',
  async (path, change) => {
    const app = await openCitationPlaces('meal');
    try {
      await editMeal(app.database, change);
      expect(await pressedOn(app, path)).toEqual(
        onEvery(path, ['content', ...mealEdits[change].lines]),
      );
    } finally {
      app.close();
    }
  },
);

test.each(each(Object.keys(mealDeletions)))(
  'a meal cited by a %s is missing once it is %s',
  async (path, deletion) => {
    const app = await openCitationPlaces('meal');
    try {
      await mealDeletions[deletion]!(app.database);
      expect(await pressedOn(app, path)).toEqual(onEvery(path, ['missing']));
    } finally {
      app.close();
    }
  },
);

test.each(citationPathNames)(
  'a meal cited by a %s opens beside another meal of the same instant',
  async path => {
    const app = await openCitationPlaces('meal');
    try {
      await addMealsAtSameInstant(app.database, 1);
      await editMeal(app.database, 'nutrition only');
      expect(await pressedOn(app, path)).toEqual(
        onEvery(path, ['content', ...mealEdits['nutrition only'].lines]),
      );
    } finally {
      app.close();
    }
  },
);
