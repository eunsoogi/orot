import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { HEALTH_PATTERN_CATALOG } from '../../healthEvidence/healthContext/healthPatternCatalog';
import { OverviewHealthPatternContent } from './OverviewHealthPatternContent';
import type {
  ComparableHealthPattern,
  HealthPatternScreenOwner,
} from './healthPatternScreenTypes';

const prepared = { plan: HEALTH_PATTERN_CATALOG[0]!, question: '합성 질문' };
const prior: ComparableHealthPattern = {
  status: 'ready',
  question: prepared.question,
  period: '합성 비교 기간',
  statement: '합성 결과',
  comparison: '합성 비교',
  rule: '합성 기준',
  references: [],
};

function fixture(initialOutcome?: ComparableHealthPattern) {
  let owned = true;
  const listeners = new Set<() => void>();
  type Launch = HealthPatternScreenOwner['launchSelected'];
  const launchSelected = jest.fn<ReturnType<Launch>, Parameters<Launch>>();
  const owner: HealthPatternScreenOwner = {
    windows: [{ weeks: 4, questions: [prepared] }],
    ownsData: () => owned,
    canAct: () => owned,
    subscribe: callback => {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
    launchSelected,
    openSource: jest.fn(),
    initialOutcome,
  };
  return {
    owner,
    launchSelected,
    retire() {
      owned = false;
      listeners.forEach(callback => callback());
    },
  };
}

test('navigation presentation starts no analysis; one selected prepared plan sends once', async () => {
  const { owner, launchSelected } = fixture();
  launchSelected.mockResolvedValue(prior);
  await render(<OverviewHealthPatternContent owner={owner} />);
  expect(screen.getByText(t('healthPatterns.questions'))).toBeVisible();
  expect(
    screen.getByText(t('healthPatterns.period', { weeks: 4 })),
  ).toBeVisible();
  expect(launchSelected).not.toHaveBeenCalled();
  // Free-form questions go through the bottom conversation composer, so the
  // screen itself must not offer a separate direct-ask button.
  expect(screen.queryByText('직접 물어보기')).toBeNull();
  await fireEvent.press(screen.getByTestId('health-pattern-question-0'));
  expect(await screen.findByText(prior.statement)).toBeVisible();
  expect(launchSelected).toHaveBeenCalledTimes(1);
  expect(launchSelected.mock.calls[0]?.[0]).toBe(prepared);
  expect(launchSelected.mock.calls[0]?.[1].weeks).toBe(4);
});

test('a previous result remains while waiting; late owner retirement hides it and drops the new reply', async () => {
  const host = fixture(prior);
  let finish!: (result: ComparableHealthPattern) => void;
  host.launchSelected.mockImplementation(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
  await render(<OverviewHealthPatternContent owner={host.owner} />);
  expect(screen.getByText(prior.statement)).toBeVisible();
  expect(host.launchSelected).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('health-pattern-question-0'));
  expect(screen.getByText(prior.statement)).toBeVisible();
  await act(async () => host.retire());
  expect(host.launchSelected.mock.calls[0]?.[1].signal.aborted).toBe(true);
  await act(async () => finish({ ...prior, statement: ' 늦은 합성 결과' }));
  expect(screen.queryByTestId('health-pattern-result')).toBeNull();
  expect(screen.getByText(t('healthPatterns.denied'))).toBeVisible();
});

test('shared pills preserve same-day Pattern originals, reveal additional sources, and retire with their owner', async () => {
  const at = '2026-10-21T08:30:00.000Z';
  const references = [
    'weight-original',
    'pressure-original',
    'other-original',
  ].map(evidenceId => ({
    sourceKind: 'personal_record' as const,
    sourceId: 'same-authorized-store',
    sourceRevision: '1',
    evidenceId,
    evidenceRevision: '1',
    locator: { kind: 'synthetic-observation', evidenceId },
    effectiveTime: at,
    reviewState: 'unknown' as const,
  }));
  const result = { ...prior, references };
  const host = fixture(result);
  await render(<OverviewHealthPatternContent owner={host.owner} />);
  const first = screen.getByTestId('health-pattern-source-0');
  const second = screen.getByTestId('health-pattern-source-1');
  expect(screen.queryByTestId('health-pattern-source-2')).toBeNull();
  await fireEvent.press(first);
  await fireEvent.press(second);
  expect(host.owner.openSource).toHaveBeenNthCalledWith(
    1,
    result,
    references[0],
  );
  expect(host.owner.openSource).toHaveBeenNthCalledWith(
    2,
    result,
    references[1],
  );
  expect(host.launchSelected).not.toHaveBeenCalled();
  await fireEvent.press(
    screen.getByRole('button', {
      name: t('ragConversation.conversation.moreEvidence', { count: 1 }),
    }),
  );
  await fireEvent.press(screen.getByTestId('health-pattern-source-2'));
  expect(host.owner.openSource).toHaveBeenNthCalledWith(
    3,
    result,
    references[2],
  );
  await act(async () => host.retire());
  expect(screen.queryByTestId('health-pattern-source-0')).toBeNull();
  expect(host.owner.openSource).toHaveBeenCalledTimes(3);
});

test('period tabs switch the local list independently of the questions and never start analysis', async () => {
  const host = fixture();
  const older = {
    plan: HEALTH_PATTERN_CATALOG[1]!,
    question: '다른 기간 합성 질문',
  };
  await render(
    <OverviewHealthPatternContent
      owner={{
        ...host.owner,
        windows: [
          { weeks: 2, questions: [] },
          { weeks: 4, questions: [prepared] },
          { weeks: 8, questions: [older] },
        ],
      }}
    />,
  );
  const period = (weeks: number) =>
    screen.getByRole('tab', { name: t('healthPatterns.period', { weeks }) });
  expect(period(4)).toHaveProp('accessibilityState', {
    selected: true,
    disabled: false,
  });
  expect(screen.getAllByTestId(/^health-pattern-question-/u)).toHaveLength(1);
  expect(screen.getByText(prepared.question)).toBeVisible();
  await fireEvent.press(period(8));
  expect(period(4)).toHaveProp('accessibilityState', {
    selected: false,
    disabled: false,
  });
  expect(period(8)).toHaveProp('accessibilityState', {
    selected: true,
    disabled: false,
  });
  expect(screen.queryByText(prepared.question)).toBeNull();
  expect(screen.getByText(older.question)).toBeVisible();
  await fireEvent.press(period(2));
  expect(period(2)).toHaveProp('accessibilityState', {
    selected: true,
    disabled: false,
  });
  expect(screen.queryByTestId('health-pattern-question-0')).toBeNull();
  expect(screen.queryByText('직접 물어보기')).toBeNull();
  expect(host.launchSelected).not.toHaveBeenCalled();
});

test.each([
  ['retrieval_failed', 'ragConversation.failureRetrieval'],
  [
    'provider_response_malformed',
    'ragConversation.failureProviderResponseMalformed',
  ],
  ['validation_failed', 'ragConversation.failureValidation'],
  ['stale_evidence', 'ragConversation.failureStaleEvidence'],
  ['provider_answer_stalled', 'ragConversation.failureAnswerStalled'],
] as const)('a comparison that ended with %s names it', async (kind, key) => {
  const host = fixture();
  host.launchSelected.mockResolvedValue({ status: 'failed', kind });
  await render(<OverviewHealthPatternContent owner={host.owner} />);
  await fireEvent.press(screen.getByTestId('health-pattern-question-0'));
  expect(await screen.findByText(t(key))).toBeVisible();
  expect(screen.queryByText(t('healthPatterns.failed'))).toBeNull();
});
