import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { eligibleHealthPatternPlans } from '../../healthEvidence/healthContext/healthPatternEligibility';
import { healthPatternQuestionCategory } from '../../healthEvidence/healthContext/healthPatternQuestionSelection';
import {
  ownedPatternScreenFixture,
  other,
  rows,
} from './testSupport/ownedPatternScreenFixture';

test.each([
  ['empty', 0, 0, 320],
  ['weight', 1, 1, 320],
  ['pressure', 2, 2, 768],
  // Weekday and weekend nights answer three different sleep questions.
  ['sleep', 1, 3, 320],
  ['weekday-sleep', 1, 1, 320],
] as const)(
  'only backed %s questions reach the selected service at every period',
  async (mode, categoryCount, count, width) => {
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
        expect(categories.size).toBe(categoryCount);
        expect(rows()).toHaveLength(count);
        expect(
          new Set(rows().map(row => row.props.accessibilityLabel)).size,
        ).toBe(count);
        expect(f.generate).toHaveBeenCalledTimes(answered);
        const displayed = new Set<string>();
        for (let index = 0; index < count; index++) {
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
          expect(categories.has(category)).toBe(true);
          expect(question.insufficientData).toBeUndefined();
          expect(result.status).toBe(
            mode === 'weekday-sleep' ? 'ready' : 'no-meaningful-difference',
          );
          expect(
            await screen.findByTestId('health-pattern-result'),
          ).toBeVisible();
          expect(screen.getByTestId('health-pattern-source-0')).toBeVisible();
          answered++;
          expect(f.generate).toHaveBeenCalledTimes(answered);
          expect(await storage.listCompletionIdentities()).toHaveLength(
            answered,
          );
        }
        expect(displayed.size).toBe(categoryCount);
        expect(f.recommend).not.toHaveBeenCalled();
      }
      if (!count) {
        await fireEvent.press(await other());
        await other();
        expect(rows()).toHaveLength(0);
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
