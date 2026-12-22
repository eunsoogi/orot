import type { PersonalSourceLease } from '../../ragConversation/personalToolSourceRoute';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import type { ComparableHealthPattern } from './healthPatternScreenTypes';
import {
  ownedPatternScreenFixture,
  rows,
} from './testSupport/ownedPatternScreenFixture';
import { expectDensePatternSourceProof } from './testSupport/expectDensePatternSourceProof';
import { t } from '../../i18n';
import { healthPatternQuestionCategory } from '../../healthEvidence/healthContext/healthPatternQuestionSelection';
import { readHealthPatternSleepEpisodes } from '../../healthEvidence/healthContext/healthPatternSleepAggregate';
import { healthContextDays } from '../../healthEvidence/healthContext/window';
import { eligibleHealthPatternPlans } from '../../healthEvidence/healthContext/healthPatternEligibility';
test.each([1, 2])(
  'mounted 8-week query delivers all independently supported categories with %i segments per observed night',
  async segments => {
    const weeks = 8;
    const f = ownedPatternScreenFixture();
    const { summary, generate, repository, setProtection } = f;
    try {
      await f.mount('dense', segments);
      await waitFor(() => expect(rows().length).toBeGreaterThanOrEqual(3));
      await fireEvent.press(
        screen.getByRole('tab', {
          name: t('healthPatterns.period', { weeks }),
        }),
      );
      await waitFor(() => expect(summary).toHaveBeenCalledTimes(2));
      const window = summary.mock.calls.at(-1)![0].window;
      const episodes = await readHealthPatternSleepEpisodes(
        f.db.database,
        healthContextDays(window),
        window,
      );
      expect(episodes.length).toBeGreaterThan(50);
      expect(episodes.every(episode => episode.memberCount === segments)).toBe(
        true,
      );
      const certified = await summary.mock.results.at(-1)?.value;
      const eligible = new Set(
        eligibleHealthPatternPlans(certified).map(
          healthPatternQuestionCategory,
        ),
      );
      expect([...eligible]).toEqual(
        expect.arrayContaining([
          'sleep:sleep',
          'weight:weight',
          'blood-pressure:blood-pressure',
          'blood-pressure:weight',
        ]),
      );
      await waitFor(() => expect(rows()).toHaveLength(4));
      expect(generate).not.toHaveBeenCalled();
      const categories = new Set<string>();
      let sleepResult: ComparableHealthPattern | undefined;
      for (let index = 0; index < 4; index++) {
        await fireEvent.press(rows()[index]!);
        await waitFor(() => expect(f.launch).toHaveBeenCalledTimes(index + 1));
        const [question, used, scope] = f.launch.mock.calls[index]!;
        const category = healthPatternQuestionCategory(question.plan);
        const value = await act(
          async () => f.launch.mock.results[index]!.value,
        );
        expect([used, scope.weeks]).toEqual([window, weeks]);
        expect(['ready', 'no-meaningful-difference']).toContain(value.status);
        categories.add(category);
        if (
          category === 'sleep:sleep' &&
          (value.status === 'ready' ||
            value.status === 'no-meaningful-difference')
        )
          sleepResult = value;
        expect(
          await screen.findByTestId('health-pattern-result'),
        ).toBeVisible();
      }
      expect([...categories].sort()).toEqual([
        'blood-pressure:blood-pressure',
        'blood-pressure:weight',
        'sleep:sleep',
        'weight:weight',
      ]);
      expect(generate).toHaveBeenCalledTimes(4);
      expect(JSON.stringify(generate.mock.calls)).not.toMatch(
        /sleep-\d+|synthetic\.watch/,
      );
      const { activeOwner } = f;
      if (!sleepResult || !activeOwner) throw Error('Missing sleep owner');
      expect(sleepResult.references).toHaveLength(episodes.length);
      await expectDensePatternSourceProof(
        activeOwner,
        sleepResult,
        repository,
        segments,
        episodes,
        setProtection,
      );
    } finally {
      await f.close();
    }
  },
);

test('the mounted Pattern citation retains only its own source read after the sheet takes actions', async () => {
  const f = ownedPatternScreenFixture();
  let selected = true;
  let ownsRoute = true;
  let sheet: PersonalSourceLease | undefined;
  try {
    await f.mount('dense', 1, {
      ownsRoute: () => ownsRoute,
      isSelected: () => selected,
      open(lease) {
        sheet = lease;
        selected = false;
        return true;
      },
    });
    await waitFor(() => expect(rows().length).toBeGreaterThanOrEqual(3));
    await fireEvent.press(rows()[0]!);
    const pill = await screen.findByTestId('health-pattern-source-0');
    const result = await act(async () => f.launch.mock.results[0]!.value);
    if (
      result.status !== 'ready' &&
      result.status !== 'no-meaningful-difference'
    )
      throw Error('Pattern comparison did not settle');
    await fireEvent.press(pill);
    const admitted = sheet?.prepare?.();
    if (!admitted) throw Error('No source admitted by the tap');
    expect(admitted.reference).toBe(result.references[0]);
    const signal = new AbortController().signal;
    expect(selected).toBe(false);
    await expect(admitted.read(signal)).resolves.toMatchObject({
      status: 'available',
      document: { sourceKind: 'personal_record' },
    });
    const owner = f.activeOwner!;
    await expect(
      owner.readSource(result, { ...admitted.reference }, () => true, signal),
    ).resolves.toMatchObject({ status: 'changed' });
    // A read admitted before the lock never publishes, even after unlock.
    const interrupted = admitted.read(signal);
    await act(async () => f.lock());
    await expect(admitted.read(signal)).resolves.toEqual({
      status: 'unavailable',
    });
    await act(async () => f.unlock());
    await expect(interrupted).resolves.toEqual({ status: 'unavailable' });
    expect(sheet?.current()).toBe(true);
    // Resuming the same open sheet proves access and the source again.
    await expect(admitted.read(signal)).resolves.toMatchObject({
      status: 'available',
    });
    sheet?.retire();
    expect(sheet?.prepare?.()).toBeUndefined();
    selected = true;
    await fireEvent.press(pill);
    const other = sheet?.prepare?.();
    if (!other) throw Error('No new source admitted by the tap');
    await expect(other.read(signal)).resolves.toMatchObject({
      status: 'available',
    });
    ownsRoute = false;
    await expect(other.read(signal)).resolves.toEqual({
      status: 'unavailable',
    });
    sheet?.retire();
  } finally {
    await f.close();
  }
});
