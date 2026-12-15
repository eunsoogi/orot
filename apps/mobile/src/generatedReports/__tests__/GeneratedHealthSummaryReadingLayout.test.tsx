import { fireEvent, render } from '@testing-library/react-native';
import { GeneratedReportContent } from '../GeneratedReportContent';

/** A saved Health Record Summary uses its reading layout; a saved Disease
 * Possibility analysis shown through the same sections keeps the shared look. */
test('only a saved Health Record Summary uses the summary reading layout', async () => {
  const hypothesis = {
    title: 'Synthetic section',
    summary: 'Synthetic section body',
    uncertainty: '',
    missingData: [],
    supportingEvidence: [],
    contraryEvidence: [],
  };
  const ui = await render(
    <GeneratedReportContent
      detail={{
        paragraphs: [],
        analysis: {
          presentation: 'symptom_summary',
          hypotheses: [hypothesis, { ...hypothesis, title: 'Second' }],
        },
      }}
    />,
  );
  expect(ui.getAllByTestId('report-a2ui-reading-section')).toHaveLength(2);
  expect(ui.getByTestId('conversation-a2ui-card')).not.toHaveStyle({
    padding: 12,
  });

  await ui.rerender(
    <GeneratedReportContent
      detail={{
        paragraphs: [],
        analysis: {
          hypotheses: [hypothesis, { ...hypothesis, title: 'Second' }],
        },
      }}
    />,
  );
  expect(ui.queryAllByTestId('report-a2ui-reading-section')).toHaveLength(0);
  expect(ui.getByTestId('conversation-a2ui-card')).toHaveStyle({
    padding: 12,
  });
});

/** The Records detail of a saved Health Record Summary wraps its saved
 * sources whole, opens each one by its own saved ordinal and keeps their
 * order; a saved Disease Possibility analysis keeps its one-line strip. */
test('saved summary sources in Records wrap whole and open their own targets in order', async () => {
  const longName =
    '합성 검사 결과지 2026년 10월 첫째 주 혈액 검사와 소변 검사 결과 페이지 3';
  const target = { standaloneSummaryRevision: 'synthetic' } as never;
  const citations = [
    { ordinal: 4, kind: 'personal_record' as const, title: longName },
    { ordinal: 1, kind: 'personal_record' as const, title: '합성 수면 기록' },
    { ordinal: 7, kind: 'external_medical' as const, title: '합성 문헌' },
  ];
  const hypothesis = {
    title: 'Synthetic section',
    summary: 'Synthetic section body',
    uncertainty: '',
    missingData: [],
    supportingEvidence: [],
    contraryEvidence: [],
  };
  const detail = (presentation?: 'symptom_summary') => ({
    paragraphs: [],
    analysis: { presentation, hypotheses: [hypothesis] },
    conversationSources: { target, citations },
  });
  const onOpenCitation = jest.fn();
  const ui = await render(
    <GeneratedReportContent
      detail={detail('symptom_summary')}
      onOpenCitation={onOpenCitation}
    />,
  );
  const strip = ui.getByTestId('rag-conversation-sources');
  expect(strip.props.horizontal).toBeUndefined();
  expect(strip).toHaveStyle({ flexDirection: 'row', flexWrap: 'wrap' });
  const first = ui.getByTestId('generated-report-source-citation-0');
  expect(first).toHaveStyle({ maxWidth: '100%' });
  expect(first.props.accessibilityLabel).toBe(longName);
  expect(ui.getByText(longName).props.numberOfLines).toBeUndefined();
  // Sources stay in saved order; the third waits behind the same "+1".
  await fireEvent.press(ui.getByRole('button', { name: '근거 1개 더 보기' }));
  for (const [index, citation] of citations.entries()) {
    await fireEvent.press(
      ui.getByTestId(`generated-report-source-citation-${index}`),
    );
    expect(onOpenCitation).toHaveBeenLastCalledWith(
      { target, ordinal: citation.ordinal },
      citation,
    );
  }
  expect(onOpenCitation).toHaveBeenCalledTimes(3);

  await ui.rerender(
    <GeneratedReportContent detail={detail()} onOpenCitation={jest.fn()} />,
  );
  expect(
    ui.getByTestId('rag-conversation-sources').props.horizontal,
  ).toBeUndefined();
  expect(ui.getByText(longName).props.numberOfLines).toBeUndefined();
});
