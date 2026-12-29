import '../../../../test-support/mocks/safeArea';
import '../../../../test-support/mocks/unlockedDevice';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as secure from '../../../storage/secureDatabase';
import {
  citationPathNames,
  openCitationPlaces,
} from '../testSupport/visitCitationPlaces';
import { shownLines, shownSource } from '../testSupport/shownSource';
import {
  editMeal,
  failKeptMealRead,
  keptMealReads,
  mealDeletions,
  mealEditNames,
  mealEdits,
  type KeptMealRead,
} from '../testSupport/visitMealChanges';

jest.mock('../../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));

type App = Awaited<ReturnType<typeof openCitationPlaces>>;
const signal = () => new AbortController().signal;

/** What a model, a tool or a new result gets for the citation of each path:
 * its check and its strict read. */
const strictAnswers = async (app: App) =>
  Object.fromEntries(
    await Promise.all(
      citationPathNames.map(async path => {
        const { registry, reference } = app.paths[path];
        return [
          path,
          [
            await registry.revalidateEvidence([reference], signal()),
            (await registry.readSource(reference, signal())).status,
          ],
        ] as const;
      }),
    ),
  );

/** Both were recorded on the code before a press got its own read. The checks
 * see neither a nutrition edit nor a lone deletion mark on two of the paths. */
const refused = {
  'new question': [false, 'changed'],
  'restored card': [false, 'missing'],
  'saved question': [false, 'missing'],
};
const unseen = {
  'new question': [true, 'available'],
  'restored card': [false, 'missing'],
  'saved question': [true, 'available'],
};

test.each(mealEditNames)(
  'a press gives no model, tool or new result the meal after an edit: %s',
  async change => {
    const app = await openCitationPlaces('meal');
    try {
      await editMeal(app.database, change);
      const before = await strictAnswers(app);
      expect(before).toEqual(change === 'nutrition only' ? unseen : refused);
      for (const path of citationPathNames) {
        const view = await app.press(path);
        expect([path, shownSource()]).toEqual([path, 'content']);
        await view.unmount();
      }
      expect(await strictAnswers(app)).toEqual(before);
    } finally {
      app.close();
    }
  },
);

test.each(Object.keys(mealDeletions))(
  'the checks of a model keep their answers once the meal is %s',
  async deletion => {
    const app = await openCitationPlaces('meal');
    try {
      await mealDeletions[deletion]!(app.database);
      expect(await strictAnswers(app)).toEqual(
        deletion.startsWith('marked') ? unseen : refused,
      );
    } finally {
      app.close();
    }
  },
);

/** Fails the opening of the database, or a statement after it. */
function failRead(step: 'the database' | KeptMealRead) {
  if (step !== 'the database') return failKeptMealRead(step);
  const open = jest.mocked(secure.openLocalAgentMemoryDatabase);
  const working = open.getMockImplementation()!;
  open.mockRejectedValue(new Error('SQLITE_BUSY'));
  return () => {
    open.mockImplementation(working);
  };
}
const steps = [
  'the database',
  ...(Object.keys(keptMealReads) as KeptMealRead[]),
] as const;

test.each(
  citationPathNames.flatMap(path => steps.map(step => [path, step] as const)),
)(
  'a meal cited by a %s is unavailable and opens on retry after a failed read of %s',
  async (path, step) => {
    const app = await openCitationPlaces('meal');
    try {
      await editMeal(app.database, 'menu name');
      const repair = failRead(step);
      try {
        const view = await app.press(path);
        expect(shownSource()).toBe('retry');
        repair();
        await fireEvent.press(screen.getByTestId('ai-feature-source-retry'));
        await waitFor(() => expect(shownSource()).toBe('content'));
        expect(shownLines().slice(1)).toEqual(mealEdits['menu name'].lines);
        await view.unmount();
      } finally {
        repair();
      }
    } finally {
      app.close();
    }
  },
);

test('a press rewrites no saved question or archived result', async () => {
  const app = await openCitationPlaces('meal');
  const rows = async () => {
    const tables = await app.database.execute(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND (name LIKE 'visit_question%' OR name LIKE 'conversation_artifact%' OR name = 'meal_entries') ORDER BY name",
    );
    const all: Record<string, unknown> = {};
    for (const { name } of tables.rows)
      all[String(name)] = (
        await app.database.execute(`SELECT * FROM ${String(name)}`)
      ).rows;
    return JSON.stringify(all);
  };
  try {
    await editMeal(app.database, 'time');
    const kept = await rows();
    expect(kept).toContain('lunch-1');
    for (const path of citationPathNames) {
      const view = await app.press(path);
      expect([path, shownSource()]).toEqual([path, 'content']);
      await view.unmount();
    }
    expect(await rows()).toBe(kept);
  } finally {
    app.close();
  }
});
