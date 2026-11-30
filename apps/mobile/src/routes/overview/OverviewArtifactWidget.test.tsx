import { useState } from 'react';
import { Text } from 'react-native';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { OverviewArtifactWidget } from './OverviewArtifactWidget';
import { InlineVisitQuestionCard } from '../../nextVisitQuestions/InlineVisitQuestionCard';
import { createInlineVisitReview } from '../../nextVisitQuestions/inlineVisitReview';
import {
  questions,
  theme,
} from '../../nextVisitQuestions/testSupport/fixtures';
import type { HealthSummaryResult } from '../../ragConversation/healthSummary';
import { appColors } from '../../layout/appColors';
import { overviewMetricStyles } from './overviewMetricStyles';
import { reference } from '../../diseaseHypotheses/taskTestSupport';

test.each([
  ['visit-questions', '진료 질문 만들기'],
  ['daily-report', '일일 보고서 만들기'],
  ['possibilities', '질환 가능성 보고서 만들기'],
  ['health-summary', '건강 정보 요약 만들기'],
] as const)(
  'requests the same typed feature from its labeled action: %s',
  async (intent, label) => {
    const create = jest.fn();
    const surface = (
      status: 'empty' | 'loading' | 'error',
      disabled?: boolean,
    ) => (
      <OverviewArtifactWidget
        intent={intent}
        state={{ status }}
        onCreate={create}
        disabled={disabled}
      />
    );
    const view = await render(surface('empty'));
    await fireEvent.press(screen.getByRole('button', { name: label }));
    expect(create).toHaveBeenLastCalledWith(intent);
    await view.rerender(surface('loading'));
    expect(screen.getByText('준비하는 중이에요.')).toBeVisible();
    await fireEvent.press(screen.getByRole('button', { name: label }));
    expect(create).toHaveBeenCalledTimes(1);
    await view.rerender(surface('error'));
    expect(screen.getByRole('alert')).toHaveTextContent(
      '결과를 준비하지 못했어요.',
    );
    await fireEvent.press(screen.getByRole('button', { name: label }));
    expect(create).toHaveBeenCalledTimes(2);
    await view.rerender(surface('empty', true));
    expect(screen.getByRole('button', { name: label })).toBeDisabled();
    await view.unmount();
  },
);

test.each([
  ['visit-questions', '진료 질문', 'checklist'],
  ['daily-report', '일일 요약', 'calendar'],
  ['possibilities', '질병 가능성', 'doc.text.magnifyingglass'],
  ['health-summary', '건강 기록 요약', 'heart.text.square'],
] as const)(
  'uses the chart title geometry for %s',
  async (intent, title, symbol) => {
    await render(
      <OverviewArtifactWidget
        intent={intent}
        state={{ status: 'empty' }}
        onCreate={jest.fn()}
      />,
    );
    const row = screen.getByTestId(`overview-artifact-${intent}-heading`);
    expect(row).toHaveStyle(overviewMetricStyles.metricHeading);
    expect(within(row).getByRole('header', { name: title })).toHaveStyle(
      overviewMetricStyles.widgetTitle,
    );
    const icon = within(row).getByTestId(
      `overview-artifact-${intent}-heading-icon`,
    );
    expect(icon).toHaveStyle(overviewMetricStyles.metricIcon);
    expect(icon.children[0]).toHaveProp('symbolName', symbol);
    expect(icon.children[0]).toHaveProp('tintColor', appColors.secondary);
  },
);

test('the existing inline Visit editor selects, edits and saves without invoking creation', async () => {
  const save = jest.fn(async () => undefined);
  const create = jest.fn();
  const openSource = jest.fn();
  function Example() {
    const [state, setState] = useState(() =>
      createInlineVisitReview(
        'selection-owner',
        [],
        [questions[0]!],
        [],
        () => 'candidate',
      ),
    );
    return (
      <OverviewArtifactWidget
        intent="visit-questions"
        state={{
          status: 'settled',
          artifact: {
            editor: (
              <InlineVisitQuestionCard
                state={state}
                onChange={setState}
                onSave={save}
                onOpenSource={openSource}
                theme={theme}
                isSaving={false}
                presentation="overview-widget"
              />
            ),
          },
        }}
        onCreate={create}
      />
    );
  }
  const view = await render(<Example />);
  expect(screen.getByRole('header', { name: '진료 질문' })).toBeVisible();
  const body = screen.getByTestId('overview-artifact-visit-questions-body');
  expect(within(body).queryAllByRole('header')).toHaveLength(0);
  expect(within(body).getByTestId('inline-visit-review')).toBeVisible();
  expect(within(body).queryByTestId('question-number-0')).toBeNull();
  expect(within(body).getByTestId('next-visit-question-0')).toHaveStyle({
    paddingVertical: 0,
  });
  expect(within(body).getByTestId('visit-rationale-preview-0')).toHaveStyle({
    marginStart: theme.tokens.minTouchTarget + theme.tokens.spacing.xs,
    marginEnd: theme.tokens.spacing.sm,
    marginBottom: theme.tokens.spacing.xs,
  });
  expect(within(body).getByTestId('visit-question-heading-0')).toHaveStyle({
    gap: theme.tokens.spacing.xs,
  });
  expect(within(body).getByTestId('next-visit-question-details-0')).toHaveStyle(
    {
      minWidth: 44,
      minHeight: 44,
    },
  );
  expect(
    within(body).getByRole('checkbox', { name: '질문 1 저장 선택' }),
  ).toBeVisible();
  expect(
    within(body).queryByTestId('overview-artifact-visit-questions-create'),
  ).toBeNull();
  await fireEvent.press(
    within(body).getByTestId('next-visit-question-details-0'),
  );
  const source = within(body).getByTestId('next-visit-source-0-0');
  expect(source).toHaveProp('accessibilityRole', 'button');
  await fireEvent.press(source);
  expect(openSource).toHaveBeenCalledWith(questions[0]!.citations[0]);
  await fireEvent.press(screen.getByTestId('inline-visit-select-0'));
  await fireEvent.changeText(
    screen.getByTestId('next-visit-question-text-0'),
    '합성 질문을 수정했어요.',
  );
  await fireEvent.press(screen.getByTestId('inline-visit-save'));
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({
      questions: [
        expect.objectContaining({ questionText: '합성 질문을 수정했어요.' }),
      ],
    }),
  );
  expect(create).not.toHaveBeenCalled();
  await fireEvent.press(
    screen.getByRole('button', { name: '진료 질문 만들기' }),
  );
  expect(create).toHaveBeenCalledWith('visit-questions');
  await view.unmount();
});

test.each(['daily-report', 'possibilities'] as const)(
  'uses the canonical report sections, with owned metadata separate from the create action: %s',
  async intent => {
    const view = await render(
      <OverviewArtifactWidget
        intent={intent}
        state={{
          status: 'settled',
          artifact: {
            report: {
              title: 'Template source title',
              introduction: '합성 소개',
              sections: [{ title: '합성 근거', content: '정확한 섹션 텍스트' }],
            },
            metadata: <Text>합성 자료 버전</Text>,
            sources: <Text>합성 출처 컨트롤</Text>,
          },
        }}
        onCreate={jest.fn()}
      />,
    );
    const body = within(screen.getByTestId(`overview-artifact-${intent}-body`));
    for (const text of [
      '합성 소개',
      '합성 근거',
      '정확한 섹션 텍스트',
      '합성 자료 버전',
      '합성 출처 컨트롤',
    ])
      expect(body.getByText(text)).toBeVisible();
    expect(body.queryByText('Template source title')).toBeNull();
    expect(body.queryByTestId(`overview-artifact-${intent}-create`)).toBeNull();
    await view.unmount();
  },
);

test('health summary preserves the original section and routes the source through its owner', async () => {
  const result: HealthSummaryResult = {
    reference: {
      summaryId: 'synthetic',
      window: {
        fromInclusive: '2026-10-01',
        toExclusive: '2026-10-02',
        timeZone: 'UTC',
      },
    },
    analysis: {
      hypotheses: [
        {
          title: '합성 요약',
          summary: '검증된 섹션',
          uncertainty: '합성 정보',
          missingData: [],
          supportingEvidence: [reference],
          contraryEvidence: [],
        },
      ],
    },
  };
  const open = jest.fn();
  const view = await render(
    <OverviewArtifactWidget
      intent="health-summary"
      state={{
        status: 'settled',
        artifact: {
          summary: { result, onOpenSource: open, onLinkError: jest.fn() },
        },
      }}
      onCreate={jest.fn()}
    />,
  );
  expect(screen.getByTestId('health-summary-period')).toBeVisible();
  expect(screen.getByText('검증된 섹션')).toBeVisible();
  await fireEvent.press(screen.getByRole('button', { name: /원문 근거 열기/ }));
  expect(open).toHaveBeenCalledWith(reference);
  await view.unmount();
});
