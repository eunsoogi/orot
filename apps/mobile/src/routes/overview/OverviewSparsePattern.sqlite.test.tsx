import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { t } from '../../i18n';
import { eligibleHealthPatternPlans } from '../../healthEvidence/healthContext/healthPatternEligibility';
import { healthPatternQuestionCategory } from '../../healthEvidence/healthContext/healthPatternQuestionSelection';
import {
  ownedPatternScreenFixture,
  modelResult,
  other,
  rows,
} from './testSupport/ownedPatternScreenFixture';

test.each([
  ['empty', 0, 320],
  ['weight', 1, 320],
  ['pressure', 2, 768],
] as const)(
  'only backed %s questions reach the selected service at every period',
  async (mode, count, width) => {
    const display = jest
      .spyOn(require('react-native'), 'useWindowDimensions')
      .mockReturnValue({
        width,
        height: 820,
        scale: 2,
        fontScale: 1.2,
      });
    const f = ownedPatternScreenFixture();
    try {
      const storage = await f.mount(mode);
      let launched = 0;
      let answered = 0;
      for (const weeks of [4, 2, 8]) {
        if (weeks !== 4)
          await fireEvent.press(
            screen.getByTestId(`health-pattern-period-${weeks}`),
          );
        await other();
        const window = f.summary.mock.calls.at(-1)![0].window;
        const available = eligibleHealthPatternPlans(
          await f.summary.mock.results.at(-1)!.value,
        );
        const categories = new Set(
          available.map(healthPatternQuestionCategory),
        );
        expect(categories.size).toBe(count);
        expect(rows()).toHaveLength(3);
        expect(f.generate).toHaveBeenCalledTimes(answered);
        const displayed = new Set<string>();
        for (let index = 0; index < 3; index++) {
          const calls = f.selectedAi.mock.calls.length;
          const grants = f.authorize.mock.calls.length;
          const row = rows()[index]!;
          expect(row).toBeVisible();
          await fireEvent.press(row);
          launched++;
          await waitFor(() => expect(f.launch).toHaveBeenCalledTimes(launched));
          const [question, used, scope] = f.launch.mock.calls.at(-1)!;
          expect([used, scope.weeks]).toEqual([window, weeks]);
          const category = healthPatternQuestionCategory(question.plan);
          displayed.add(category);
          const result = await act(
            async () => f.launch.mock.results.at(-1)!.value,
          );
          if (index < count) {
            expect(categories.has(category)).toBe(true);
            expect(question.insufficientData).toBeUndefined();
            expect(result.status).toBe('no-meaningful-difference');
            expect(
              await screen.findByTestId('health-pattern-result'),
            ).toBeVisible();
            expect(screen.getByTestId('health-pattern-source-0')).toBeVisible();
            answered++;
          } else {
            expect(categories.has(category)).toBe(false);
            expect(question.insufficientData).toBe(true);
            expect(result.status).toBe('non-comparable');
            expect(
              await screen.findByText(t('healthPatterns.nonComparable')),
            ).toBeVisible();
            expect(f.selectedAi).toHaveBeenCalledTimes(calls);
            expect(f.authorize).toHaveBeenCalledTimes(grants);
          }
          expect(f.generate).toHaveBeenCalledTimes(answered);
          expect(await storage.listCompletionIdentities()).toHaveLength(
            answered,
          );
        }
        expect(displayed.size).toBe(3);
        expect(f.recommend).not.toHaveBeenCalled();
      }
      if (!count) {
        await fireEvent.press(await other());
        await other();
        expect(rows()).toHaveLength(3);
        expect(screen.queryByTestId('health-pattern-result')).toBeNull();
        expect(f.selectedAi).not.toHaveBeenCalled();
        expect(f.generate).not.toHaveBeenCalled();
        expect(f.authorize).not.toHaveBeenCalled();
      }
    } finally {
      await f.close();
      display.mockRestore();
    }
  },
);

test('a source mutation during generation cannot publish the late proposal or spend another call', async () => {
  const f = ownedPatternScreenFixture();
  try {
    const storage = await f.mount('weight');
    const previous = rows().map(row => row.props.accessibilityLabel);
    const weight = await f.repository.get('health_observation', 'weight-1');
    if (!weight) throw Error('Missing synthetic weight');
    f.generate.mockImplementationOnce(async () => {
      await f.repository.put('health_observation', {
        ...weight,
        value: { kind: 'quantity', amount: 71, unit: 'kg' },
      });
      return modelResult({
        plans: [
          {
            exposure: 'body-mass',
            outcome: 'body-mass',
            alignment: 'same_civil_day',
            group: 'weekday_vs_weekend_observed',
            questionAst: ['comparison', 'outcome', 'similarity'],
          },
        ],
      });
    });
    await fireEvent.press(await other());
    await other();
    expect(f.generate).toHaveBeenCalledTimes(1);
    expect(await f.recommend.mock.results[0]!.value).toEqual([]);
    expect(rows().map(row => row.props.accessibilityLabel)).toEqual(previous);
    expect(f.launch).not.toHaveBeenCalled();
    expect(await storage.listCompletionIdentities()).toEqual([]);
  } finally {
    await f.close();
  }
});
