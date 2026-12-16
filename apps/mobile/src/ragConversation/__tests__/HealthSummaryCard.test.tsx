import { fireEvent, render, screen } from '@testing-library/react-native';
import { styles } from '../ConversationScreen.styles';
import { HealthSummaryCard } from '../HealthSummaryCard';
import { reference } from '../../diseaseHypotheses/testSupport/taskTestSupport';
import { OMITTED_SUMMARY_CONTENT_NOTE } from '../../diseaseHypotheses/summaryPartialValidation';

test('shows the admitted period, sections and source without claiming a save or offering a retry', async () => {
  const onOpenSource = jest.fn();
  await render(
    <HealthSummaryCard
      result={{
        reference: {
          summaryId: 'id',
          window: {
            fromInclusive: '2026-10-01T00:00:00Z',
            toExclusive: '2026-10-05T00:00:00Z',
            timeZone: 'UTC',
          },
        },
        analysis: {
          hypotheses: [
            {
              title: '수면',
              summary: '수면 기록이에요.',
              uncertainty: '기록이 없는 날은 알 수 없어요.',
              missingData: ['추가 기록이 없어요.'],
              supportingEvidence: [reference],
              contraryEvidence: [],
            },
          ],
          savedSummary: { status: 'failed' },
        },
      }}
      onOpenSource={onOpenSource}
      onLinkError={jest.fn()}
    />,
  );
  for (const text of [
    '수면',
    '수면 기록이에요.',
    '기록이 없는 날은 알 수 없어요.',
    '추가 기록이 없어요.',
  ]) {
    const prose = screen.getByText(text);
    expect(prose).toHaveStyle(styles.messageText);
    expect(prose.props.allowFontScaling).toBe(true);
    expect(prose.props.adjustsFontSizeToFit).toBe(false);
    expect(prose.props.maxFontSizeMultiplier).toBeUndefined();
    expect(prose.props.numberOfLines).toBeUndefined();
  }
  expect(screen.getByText(/미만 \(UTC\)/)).toBeTruthy();
  expect(screen.getByText('기록이 없는 날은 알 수 없어요.')).toBeTruthy();
  expect(screen.getByText('저장하지 못했어요.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: /원문 근거 열기/ }));
  expect(onOpenSource).toHaveBeenCalledWith(reference);
  // A failed save stays read-only: saving again would mean summary creation.
  expect(screen.queryByTestId('health-summary-retry')).toBeNull();
});

test('keeps actual content-review warnings without a generic incomplete notice', async () => {
  await render(
    <HealthSummaryCard
      result={{
        reference: {
          summaryId: 'id',
          window: {
            fromInclusive: '2026-10-01T00:00:00Z',
            toExclusive: '2026-10-05T00:00:00Z',
            timeZone: 'UTC',
          },
        },
        analysis: {
          hypotheses: [],
          incompleteEvidence: true,
          omittedUnsupportedContent: true,
          savedSummary: {
            status: 'saved',
            id: 'id',
            modelName: 'Model',
            createdAt: '2026-10-05T00:00:00Z',
            contentReviewIssues: [
              'prescription',
              'sleep_count',
              'sleep_duration',
              'step_unit',
            ],
          },
        },
      }}
      onOpenSource={jest.fn()}
      onLinkError={jest.fn()}
    />,
  );
  expect(screen.getByText(OMITTED_SUMMARY_CONTENT_NOTE)).toBeTruthy();
  expect(
    screen.queryByText('일부 자료를 확인하지 못해 제공된 기록만 요약했어요.'),
  ).toBeNull();
  expect(screen.getAllByRole('alert')).toHaveLength(5);
});
