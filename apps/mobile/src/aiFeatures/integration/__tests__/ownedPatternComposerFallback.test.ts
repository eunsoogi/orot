import { providerSuccess } from '@orot/model-runtime';
import { t } from '../../../i18n';
import { healthPatternPlanFor } from '../../../healthEvidence/healthContext/healthPatternCatalog';
import { weekdayWeekendGroup } from '../../../healthEvidence/healthContext/healthPatternWeekdayWeekend';
import { prepareOverviewHealthPatternQuestions } from '../../../routes/overview/healthPatternQuestionLabels';
import { capturePatternComposerTurn } from '../../../routes/overview/patternComposerRouteOffer';
import { proposeOwnedComposerFeature } from '../resolveComposerHealthPattern';
import {
  choice,
  fixture,
} from '../testSupport/conversationTemplateProposalFixture';

const planId =
  'same_civil_day:body-mass:systolic-pressure:lower_vs_upper_observed';
const comparison = '지난 4주 수면 시간과 걸음 수를 내 기록으로 비교해줘';

const offered = [
  ...(
    ['body-mass', 'steps', 'workout-sessions', 'systolic-pressure'] as const
  ).map(metric =>
    healthPatternPlanFor(
      metric,
      metric,
      'same_civil_day',
      weekdayWeekendGroup,
    )!,
  ),
  healthPatternPlanFor(
    'asleep-duration',
    'steps',
    'following_civil_day',
    'lower_vs_upper_observed',
  )!,
];

test.each(['4', '2'])(
  'the fifth displayed question is in the existing composer offer for a %s-week request',
  async weeks => {
    const questions = prepareOverviewHealthPatternQuestions(offered);
    const last = questions[4]!;
    const launch = jest.fn(async () => ({ status: 'non-comparable' as const }));
    const turn = capturePatternComposerTurn({
      window: { weeks: 4, questions },
      isCurrent: () => true,
      launch,
    });
    expect(turn?.planIds).toEqual(offered.map(plan => plan.id));
    const f = fixture(
      choice({ intent: 'health-pattern:' + last.plan.id, weeks }),
    );
    const proposal = await proposeOwnedComposerFeature({
      ...f.input,
      question: `지난 ${weeks}주 수면 시간과 다음 날 걸음 수를 비교해 줘`,
      observer: { ...f.input.observer, healthPatternComposerTurn: turn },
    });
    expect(f.generate).toHaveBeenCalledTimes(1);
    expect(launch).not.toHaveBeenCalled();
    if (weeks === '4') {
      await expect(proposal?.runPattern?.()).resolves.toEqual({
        status: 'no_evidence',
      });
      expect(launch).toHaveBeenCalledTimes(1);
      expect(launch).toHaveBeenCalledWith(last, 4, expect.any(Object));
    } else {
      await expect(proposal?.runPattern?.()).resolves.toMatchObject({
        status: 'answer',
        answer: t('healthPatterns.comparison.chooseQuestion'),
      });
      expect(launch).not.toHaveBeenCalled();
    }
  },
);

test('display-only questions never expand the set offered to the composer provider', () => {
  const capture = (count: number) =>
    capturePatternComposerTurn({
      window: {
        weeks: 4,
        questions: prepareOverviewHealthPatternQuestions(
          offered.slice(0, count),
        ),
      },
      isCurrent: () => true,
      launch: jest.fn(),
    });
  expect(capture(0)).toBeUndefined();
  expect(capture(1)?.planIds).toEqual([offered[0]!.id]);
});

test.each([
  [{ status: 'failed', kind: 'retrieval_failed' }, 'retrieval_failed'],
  [
    { status: 'failed', kind: 'provider_response_malformed' },
    'provider_response_malformed',
  ],
  [{ status: 'failed', kind: 'stale_evidence' }, 'stale_evidence'],
  [{ status: 'failed' }, 'validation_failed'],
  [{ status: 'model-unavailable' }, 'provider_unavailable'],
  [{ status: 'denied' }, 'consent_required'],
] as const)(
  'a comparison started from the composer keeps the cause of %j',
  async (outcome, kind) => {
    const questions = prepareOverviewHealthPatternQuestions(offered);
    const turn = capturePatternComposerTurn({
      window: { weeks: 4, questions },
      isCurrent: () => true,
      launch: async () => outcome,
    });
    await expect(
      turn?.select(
        questions[0]!.plan.id,
        new AbortController().signal,
        () => true,
        {} as never,
      ),
    ).resolves.toEqual({ status: 'failure', kind });
  },
);

function offer(intent: 'ordinary' | 'health-pattern-clarify') {
  const f = fixture(choice({ intent }));
  const current = jest.fn(() => true);
  const readDetails = jest.fn(async () => ({ status: 'no_evidence' as const }));
  return {
    f,
    current,
    readDetails,
    propose(question: string) {
      return proposeOwnedComposerFeature({
        ...f.input,
        question,
        observer: {
          ...f.input.observer,
          healthPatternComposerTurn: {
            weeks: 4,
            planIds: [planId],
            isCurrent: current,
            select: readDetails,
          },
        },
      });
    },
  };
}

test('an unmatched explicit comparison uses the existing current Pattern clarification without reading details', async () => {
  const p = offer('health-pattern-clarify');
  const result = await p.propose(comparison);
  expect(result).toMatchObject({
    intent: 'health-pattern-clarify',
    spent: true,
  });
  await expect(result?.runPattern?.()).resolves.toEqual({
    status: 'answer',
    answer: t('healthPatterns.comparison.chooseQuestion'),
    citations: [],
  });
  expect(p.f.generate).toHaveBeenCalledTimes(1);
  expect(p.readDetails).not.toHaveBeenCalled();
  const system = p.f.generate.mock.calls[0]?.[0]?.messages[0];
  const guidance = system?.role === 'system' ? system.content : undefined;
  expect(guidance).toContain(
    'choose health-pattern-clarify when zero or multiple offered plans match',
  );
  expect(guidance).toContain('Do not use clarification for an ordinary lookup');
});

test('ordinary and retired offers cannot dispatch a Pattern clarification', async () => {
  const ordinary = offer('ordinary');
  const answer = await ordinary.propose('지난주 수면 시간은 얼마였지?');
  expect(answer).toMatchObject({ intent: 'ordinary', spent: true });
  expect(answer?.runPattern).toBeUndefined();
  expect(ordinary.f.generate).toHaveBeenCalledTimes(1);
  expect(ordinary.readDetails).not.toHaveBeenCalled();

  const retired = offer('ordinary');
  retired.current.mockReturnValue(false);
  expect(await retired.propose(comparison)).toMatchObject({
    intent: 'ordinary',
    spent: true,
  });
  const request = retired.f.generate.mock.calls[0]?.[0];
  expect(JSON.stringify(request?.tools)).not.toContain('health-pattern');
  expect(retired.f.generate).toHaveBeenCalledTimes(1);
  expect(retired.readDetails).not.toHaveBeenCalled();
});

test('retiring only the Pattern offer during the existing call leaves the live composer ordinary', async () => {
  const p = offer('health-pattern-clarify');
  p.f.generate.mockImplementationOnce(async () => {
    p.current.mockReturnValue(false);
    return providerSuccess(choice({ intent: 'health-pattern-clarify' }));
  });
  const result = await p.propose(comparison);
  expect(result).toMatchObject({ intent: 'ordinary', spent: true });
  expect(result?.runPattern).toBeUndefined();
  expect(p.f.generate).toHaveBeenCalledTimes(1);
  expect(p.readDetails).not.toHaveBeenCalled();
});

const compared = { status: 'answer', answer: 'compared', citations: [] };
test.each([
  ['before a model was asked', false, undefined],
  ['after a model was asked', true, compared],
] as const)(
  'a comparison that loses its screen %s leaves the question answered once',
  async (_when, asks, outcome) => {
    let shown = true;
    const f = fixture(
      choice({ intent: `health-pattern:${planId}`, weeks: '4' }),
    );
    const beforeModelRequest = jest.fn(() => true);
    const result = await proposeOwnedComposerFeature({
      ...f.input,
      question: comparison,
      observer: {
        ...f.input.observer,
        beforeModelRequest,
        healthPatternComposerTurn: {
          weeks: 4,
          planIds: [planId],
          isCurrent: () => shown,
          async select(_plan, _signal, _current, origin) {
            if (asks) origin.observer.beforeModelRequest?.();
            shown = false;
            return asks
              ? { status: 'answer', answer: 'compared', citations: [] }
              : { status: 'failure', kind: 'cancelled' };
          },
        },
      },
    });
    // Choosing the comparison was a request of its own.
    beforeModelRequest.mockClear();
    await expect(result?.runPattern?.()).resolves.toEqual(outcome);
    // Undefined hands the question to the ordinary answer.
    expect(beforeModelRequest).toHaveBeenCalledTimes(asks ? 1 : 0);
  },
);
