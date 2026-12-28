import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { t } from '../../i18n';
import { healthContextDays } from '../../healthEvidence/healthContext/window';
import { presentSavedHealthPattern } from './healthPatternResultPresentation';
import {
  ownedPatternScreenFixture,
  modelResult,
  other,
  rows,
} from './testSupport/ownedPatternScreenFixture';

test.each([1, 2])(
  'weekday-only sleep in %i segments gives a cited mean without inventing a weekend comparison in any period',
  async segments => {
    const f = ownedPatternScreenFixture();
    const question = '기록이 있는 밤의 평균 수면 시간은 얼마였나요?';
    try {
      const detailReads: string[] = [];
      f.db.hooks.afterStatement = sql => {
        if (
          sql.includes('e.member_ids') ||
          sql.includes('JOIN json_each(?) member')
        )
          detailReads.push(sql);
      };
      const storage = await f.mount('weekdays', segments);
      expect(detailReads).toHaveLength(0);
      for (const [index, weeks] of [4, 2, 8].entries()) {
        const priorReads = detailReads.length;
        if (index)
          await fireEvent.press(
            screen.getByRole('tab', {
              name: t('healthPatterns.period', { weeks }),
            }),
          );
        await other();
        const window = f.summary.mock.calls.at(-1)![0].window;
        expect(healthContextDays(window)).toHaveLength(7 * weeks);
        expect(rows().length).toBe(3);
        expect(screen.getByRole('button', { name: /체중/u })).toBeVisible();
        expect(screen.getByRole('button', { name: /혈압/u })).toBeVisible();
        expect(screen.queryByText(/평일과 주말의 수면 시간/u)).toBeNull();
        expect(detailReads.length).toBe(priorReads);
        expect(f.generate).toHaveBeenCalledTimes(index);
        await fireEvent.press(screen.getByRole('button', { name: question }));
        await waitFor(() => expect(f.launch).toHaveBeenCalledTimes(index + 1));
        const answer = await act(
          async () => f.launch.mock.results[index]!.value,
        );
        expect(f.launch.mock.calls[index]![1]).toEqual(window);
        expect(f.generate).toHaveBeenCalledTimes(index + 1);
        expect(detailReads.length).toBeGreaterThan(priorReads);
        expect(answer.status).toBe('ready');
        if (answer.status !== 'ready')
          throw Error('Missing observed-night mean');
        const wire = JSON.stringify(f.generate.mock.calls[index]![0].messages);
        expect(wire).toContain('observedMean');
        expect(wire).not.toMatch(
          /upperMean|lowerMean|threshold|outcomeDifference|sleep-\d+|synthetic\.watch|member_ids/,
        );
        expect(answer.statement).toContain('7시간 0분');
        expect(
          within(screen.getByTestId('health-pattern-result')).getAllByText(
            /7시간 0분/u,
          ),
        ).toHaveLength(1);
        expect(answer.comparison).not.toMatch(/\d+일분/u);
        expect(answer.retainedAnswer).not.toMatch(/\d+일분/u);
        // The open Conversation shows this text; the mean appears once there too.
        expect(answer.retainedAnswer?.match(/7시간 0분/gu)).toHaveLength(1);
        expect(answer.references.length).toBeGreaterThan(0);
        expect(answer.rule).not.toMatch(/주말|차이|진단|최소/u);
        expect(
          within(screen.getByTestId('health-pattern-result')).getByText(
            answer.statement,
          ),
        ).toBeVisible();
        const exact = /\d+\s*(일분|쌍|일\)|밤)|\d{4}년|\d+월 \d+일/u;
        const card = () => screen.getByTestId('health-pattern-result');
        expect(within(card()).queryByText(exact)).toBeNull();
        const source = await f.activeOwner!.readSource(
          answer,
          answer.references[0]!,
          () => true,
          new AbortController().signal,
        );
        expect(source.status).toBe('available');
        // Opening protected detail does not move exact counts onto the card.
        expect(within(card()).queryByText(exact)).toBeNull();
        const turns = await storage.listCompletionIdentities();
        expect(turns).toHaveLength(index + 1);
        const saved = await storage.readSessionPresentationMany(
          f.sid,
          0,
          turns.map(row => row.messageId),
        );
        const pattern = saved.find(
          row =>
            row?.status === 'complete' &&
            row.healthPattern?.window.fromInclusive === window.fromInclusive,
        );
        if (pattern?.status !== 'complete' || !pattern.healthPattern)
          throw Error('Missing saved sleep answer');
        expect(pattern.healthPattern).not.toHaveProperty('upper');
        expect(pattern.healthPattern).not.toHaveProperty('outcomeDifference');
        expect(pattern.healthPattern).toMatchObject({
          observed: { count: answer.references.length / segments },
        });
        expect(presentSavedHealthPattern(pattern.healthPattern)).toMatchObject({
          question,
          period: `분석 기간 ${weeks}주`,
          statement: answer.statement,
          comparison: answer.comparison,
          rule: answer.rule,
        });
        const reopened = presentSavedHealthPattern(pattern.healthPattern)!;
        for (const text of [
          reopened.period,
          reopened.statement,
          reopened.comparison,
        ])
          expect(text).not.toMatch(exact);
        expect(f.generate).toHaveBeenCalledTimes(index + 1);
      }
    } finally {
      await f.close();
    }
  },
);

test('a provider cannot replace an observed average with a comparison, a different number or an uncited result', async () => {
  const f = ownedPatternScreenFixture();
  try {
    const storage = await f.mount('weekdays');
    for (const reply of [
      modelResult({ presentation: 'difference-first' }, ['e1']),
      modelResult({ presentation: 'observed-average', observedMean: 91_000 }, [
        'e1',
      ]),
      modelResult({ presentation: 'observed-average' }),
    ]) {
      f.generate.mockResolvedValueOnce(reply);
      await fireEvent.press(
        screen.getByRole('button', {
          name: t('healthPatterns.question.recordedSleep'),
        }),
      );
      await other();
      expect(
        await screen.findByText(t('ragConversation.failureValidation')),
      ).toBeVisible();
      expect(screen.queryByTestId('health-pattern-result')).toBeNull();
    }
    expect(f.generate).toHaveBeenCalledTimes(3);
    expect(await storage.listCompletionIdentities()).toHaveLength(0);
  } finally {
    await f.close();
  }
});
