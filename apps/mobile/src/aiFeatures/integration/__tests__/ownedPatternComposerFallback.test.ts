import { providerSuccess } from '@orot/model-runtime';
import { t } from '../../../i18n';
import { proposeOwnedComposerFeature } from '../resolveComposerHealthPattern';
import {
  choice,
  fixture,
} from '../testSupport/conversationTemplateProposalFixture';

const planId =
  'same_civil_day:body-mass:systolic-pressure:lower_vs_upper_observed';
const comparison = '지난 4주 수면 시간과 걸음 수를 내 기록으로 비교해줘';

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
