import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import {
  HEALTH_PATTERN_CATALOG,
  recordedSleepPlan,
} from '../../healthEvidence/healthContext/healthPatternCatalog';
import { t } from '../../i18n';
import { SavedHealthPatternMessage } from '../../ragConversation/SavedHealthPatternMessage';
import { savedHealthPattern as saved } from '../../storage/testSupport/savedHealthPatternFixture';
import { OverviewHealthPatternContent } from './OverviewHealthPatternContent';
import { presentSavedHealthPattern } from './healthPatternResultPresentation';
import type {
  ComparableHealthPattern,
  HealthPatternScreenOwner,
} from './healthPatternScreenTypes';

const selected = {
  plan: HEALTH_PATTERN_CATALOG[0]!,
  question: '합성 비교 질문',
};
const result: ComparableHealthPattern = {
  status: 'ready',
  question: selected.question,
  period: '합성 비교 기간',
  statement: '합성 답변',
  comparison: '합성 두 그룹 값',
  rule: '합성 비교 기준',
  references: [
    {
      sourceKind: 'personal_record',
      sourceId: 'synthetic-record',
      sourceRevision: '1',
      evidenceId: 'synthetic-value',
      evidenceRevision: '1',
      locator: { kind: 'synthetic-observation' },
      unit: 'kg',
      effectiveTime: '2026-09-02T00:00:00Z',
      reviewState: 'unknown',
    },
  ],
};
const owner: HealthPatternScreenOwner = {
  windows: [{ weeks: 4, questions: [selected] }],
  ownsData: () => true,
  canAct: () => true,
  subscribe: () => () => {},
  launchSelected: async () => ({ status: 'failed' }),
  openSource: () => {},
};
const surface = 'saved-template-text-surface';

function expectAnswerInsideCard(answer: ComparableHealthPattern) {
  const card = within(screen.getByTestId(surface));
  for (const text of [
    answer.question,
    answer.period,
    answer.statement,
    answer.comparison,
    answer.rule,
  ]) {
    expect(card.getByText(text)).toBeVisible();
  }
  expect(card.getByRole('header', { name: answer.question })).toBeVisible();
  expect(card.queryByText('저장됨')).toBeNull();
  return card;
}

test('active Pattern answer uses the shared reading card; its sources stay outside', async () => {
  await render(
    <OverviewHealthPatternContent
      owner={{ ...owner, initialOutcome: result }}
    />,
  );
  const card = expectAnswerInsideCard(result);
  expect(card.getByTestId('health-pattern-result')).toBeVisible();
  expect(card.queryByTestId('health-pattern-source-0')).toBeNull();
  expect(screen.getByTestId('health-pattern-source-0')).toBeVisible();
});

test('an unsuccessful active request keeps its status outside any answer card', async () => {
  await render(<OverviewHealthPatternContent owner={owner} />);
  expect(screen.queryByTestId(surface)).toBeNull();
  await fireEvent.press(screen.getByTestId('health-pattern-question-0'));
  expect(await screen.findByText(t('healthPatterns.failed'))).toBeVisible();
  expect(screen.queryByTestId(surface)).toBeNull();
});

test('the archived Pattern message reuses the same reading card with the saved period', async () => {
  const answer = presentSavedHealthPattern(saved);
  if (!answer)
    throw new Error('Expected the saved comparison to be presentable.');
  await render(<SavedHealthPatternMessage result={saved} />);
  expect(
    expectAnswerInsideCard(answer).getByTestId('saved-health-pattern-result'),
  ).toBeVisible();
});

test('unavailable archived content renders no answer card', async () => {
  await render(
    <SavedHealthPatternMessage result={{ ...saved, planId: 'unavailable' }} />,
  );
  expect(screen.getByText(t('healthPatterns.savedUnavailable'))).toBeVisible();
  expect(screen.queryByTestId(surface)).toBeNull();
});

test('an archived one-series sleep mean appears once on the shared card', async () => {
  await render(
    <SavedHealthPatternMessage
      result={{
        version: 2,
        planId: recordedSleepPlan.id,
        window: saved.window,
        status: 'ready',
        presentation: 'observed-average',
        observed: { mean: 25_200, count: 7 },
      }}
    />,
  );
  expect(
    within(screen.getByTestId('saved-health-pattern-result')).getAllByText(
      /7시간 0분/u,
    ),
  ).toHaveLength(1);
});
