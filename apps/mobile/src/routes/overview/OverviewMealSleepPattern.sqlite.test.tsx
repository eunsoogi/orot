import '../../../test-support/mocks/safeArea';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  commitMealDeletion,
  readMeal,
  markMealDeleted,
  updateMeal,
} from '@orot/storage';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { openSavedRecordSource } from '../../aiFeatures/integration/openSavedRecordSource';
import { readRetainedRecordSource } from '../../aiFeatures/integration/readRetainedRecordSource';
import {
  privateMenuName,
  seedPatternMeal,
  seedPatternNight,
} from '../../aiFeatures/integration/testSupport/selectedPatternMeals';
import type { SavedRecordSummarySource } from '../../diseaseHypotheses/savedSummaries';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import { presentSavedHealthPattern } from './healthPatternResultPresentation';
import {
  other,
  ownedPatternScreenFixture,
  rows,
} from './testSupport/ownedPatternScreenFixture';

jest.mock('../../assistantAppearance/AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => ({
    ready: true,
    value: { name: '합성 비서', avatar: 'neutral' },
    edit: jest.fn(),
  }),
}));

const sheetId = 'conversation-personal-source-sheet';
const mealQuestion = /식사 기록 시각/u;

/** Eight past evenings: later last meals come with shorter sleep. */
async function seed(f: ReturnType<typeof ownedPatternScreenFixture>) {
  await prepareBorrowedDatabase(f.db.database);
  const local = (daysAgo: number, hour: number, minute = 0) => {
    const value = new Date();
    value.setDate(value.getDate() - daysAgo);
    value.setHours(hour, minute, 0, 0);
    return value;
  };
  for (let index = 0; index < 8; index++) {
    const day = index + 3;
    const late = index >= 4;
    const at = local(day, late ? 21 : 18, index);
    await seedPatternMeal(
      f.db.database,
      `meal-${index}`,
      at.toISOString(),
      -at.getTimezoneOffset(),
    );
    await seedPatternNight(
      f.repository,
      `night-${index}`,
      local(day, 23).toISOString(),
      local(day - 1, late ? 5 : 7).toISOString(),
    );
  }
}

test('a meal question opens in the shared card, its pills open the meal and the night, and it reopens as saved', async () => {
  const f = ownedPatternScreenFixture();
  try {
    await seed(f);
    const traces: string[] = [];
    f.db.hooks.afterStatement = sql => {
      traces.push(sql);
    };
    await f.mount('empty', 2, 'pushed-route');
    await other();
    // Opening the screen offers the question without a meal ID or a model call.
    const opened = traces.filter(sql => /meal_(entries|photos) /u.test(sql));
    const reads = opened.filter(sql => sql.trimStart().startsWith('SELECT'));
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.join('\n')).not.toMatch(
      /meal\.id|payload_json|menu|meal_photos/u,
    );
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.launch).not.toHaveBeenCalled();

    expect(rows().length).toBeGreaterThan(0);
    await fireEvent.press(screen.getAllByText(mealQuestion)[0]!);
    await waitFor(() => expect(f.launch).toHaveBeenCalledTimes(1));
    const result = await act(async () => f.launch.mock.results[0]!.value);
    if (!('statement' in result)) throw Error('Missing meal comparison');
    expect(await screen.findByText(result.statement)).toBeVisible();
    expect(screen.getByTestId('health-pattern-result')).toBeVisible();
    expect(
      screen.getByText(/자정이 지나도 잠들기 전에 먹은 식사는 전날 식사로/u),
    ).toBeVisible();
    expect(screen.queryByText(/뜻하지 않아요/u)).toBeNull();
    const wire = JSON.stringify(f.generate.mock.calls.map(call => call[0]));
    expect(wire).not.toContain(privateMenuName);
    expect(wire).not.toMatch(/meal-\d|night-\d/u);
    const calls = f.generate.mock.calls.length;

    const seen = { meal: false, sleep: false };
    const pills = screen.getAllByTestId(/^health-pattern-source-\d+$/u).length;
    for (let index = 0; index < pills && !(seen.meal && seen.sleep); index++) {
      await fireEvent.press(
        screen.getByTestId(`health-pattern-source-${index}`),
      );
      expect(await screen.findByTestId(sheetId)).toBeVisible();
      await fireEvent(screen.getByTestId('ai-feature-source-detail'), 'layout');
      await waitFor(() =>
        expect(screen.queryByTestId('ai-feature-source-loading')).toBeNull(),
      );
      expect(screen.getByTestId('ai-feature-source-content')).toBeVisible();
      if (screen.queryByText(privateMenuName)) seen.meal = true;
      else seen.sleep = true;
      await fireEvent.press(
        screen.getByTestId('conversation-personal-source-close'),
      );
    }
    expect(seen).toEqual({ meal: true, sleep: true });

    const unexpected = jest.fn(async () => {
      throw Error('A saved result must not read or compute again');
    });
    const reopen = async () => {
      const reader = createGeneratedReportReader(
        f.db.database,
        { data: unexpected, records: unexpected },
        db => db === f.db.database,
      );
      const [row, ...rest] = await reader.list();
      expect(rest).toEqual([]);
      const detail = await reader.read(row!, new AbortController().signal);
      if (!detail?.healthPattern) throw Error('Missing saved comparison');
      expect(presentSavedHealthPattern(detail.healthPattern)).toMatchObject({
        statement: result.statement,
        rule: result.rule,
      });
    };
    await reopen();
    const stored = await f.db.database.execute(
      'SELECT result_json FROM conversation_artifacts',
    );
    const { sources } = JSON.parse(String(stored.rows[0]?.result_json)) as {
      sources: SavedRecordSummarySource[];
    };
    const meals = sources.filter(
      source => source.records[0]?.kind === 'meal_record',
    );
    expect(meals.length).toBeGreaterThanOrEqual(6);
    // A saved citation keeps no meal time and no menu.
    expect(JSON.stringify(stored.rows)).not.toContain(privateMenuName);
    expect(meals.every(meal => meal.reference.effectiveTime === null)).toBe(
      true,
    );
    const first = meals.find(meal => meal.records[0]?.id === 'meal-0')!;
    const openSaved = () =>
      readRetainedRecordSource(
        first,
        createLocalEvidenceData(f.db.database) as AiFeatureLocalData,
        new AbortController().signal,
        false,
      );
    await expect(openSaved()).resolves.toMatchObject({
      status: 'available',
      document: { source: { id: 'meal-0' } },
    });

    // Moving the meal closes the saved evidence to new use, while the person's
    // own link still opens the meal as it is now.
    const moved = (await readMeal(f.db.database, 'meal-0'))!.meal;
    const occurredAt = new Date(
      Date.parse(moved.occurredAt) + 60_000,
    ).toISOString();
    await updateMeal(f.db.database, { ...moved, occurredAt });
    await expect(openSaved()).resolves.toEqual({ status: 'changed' });
    await expect(
      openSavedRecordSource(
        first,
        createLocalEvidenceData(f.db.database) as AiFeatureLocalData,
        new AbortController().signal,
      ),
    ).resolves.toMatchObject({
      status: 'available',
      document: { source: { id: 'meal-0', occurredAt } },
    });
    await reopen();

    // Deleting a cited meal withdraws that citation; the saved result stays.
    await markMealDeleted(f.db.database, 'meal-0', new Date().toISOString());
    await commitMealDeletion(f.db.database, 'meal-0');
    const withdrawn = await f.db.database.execute(
      'SELECT record_kind, record_id FROM conversation_artifact_withdrawn_sources',
    );
    expect(withdrawn.rows).toEqual([
      expect.objectContaining({
        record_kind: 'meal_record',
        record_id: 'meal-0',
      }),
    ]);
    await expect(openSaved()).resolves.toEqual({ status: 'missing' });
    await reopen();
    expect(unexpected).not.toHaveBeenCalled();
    expect(f.generate).toHaveBeenCalledTimes(calls);
  } finally {
    await f.close();
  }
});

test('without enough meal records the meal questions are not offered', async () => {
  const f = ownedPatternScreenFixture();
  try {
    await seed(f);
    for (let index = 0; index < 3; index++) {
      const id = `meal-${index}`;
      await markMealDeleted(f.db.database, id, new Date().toISOString());
      await commitMealDeletion(f.db.database, id);
    }
    await f.mount('empty', 2, 'pushed-route');
    await other();
    expect(screen.queryAllByText(mealQuestion)).toEqual([]);
  } finally {
    await f.close();
  }
});
