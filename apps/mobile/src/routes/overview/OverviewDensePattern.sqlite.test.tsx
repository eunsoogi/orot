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
        ]),
      );
      await waitFor(() => expect(rows()).toHaveLength(3));
      expect(generate).not.toHaveBeenCalled();
      const categories = new Set<string>();
      let sleepResult: ComparableHealthPattern | undefined;
      for (let index = 0; index < 3; index++) {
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
        'sleep:sleep',
        'weight:weight',
      ]);
      expect(generate).toHaveBeenCalledTimes(3);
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
