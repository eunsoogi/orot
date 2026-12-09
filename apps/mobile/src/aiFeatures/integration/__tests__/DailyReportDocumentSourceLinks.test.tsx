// Saved Daily Summary source links show a cited document's name, exam date
// and page; other links keep their numbered copy. Synthetic data only.
import { createDailyReportIdentity } from '@orot/domain';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { reference } from '../../../diseaseHypotheses/taskTestSupport';
import { DailyReportSourceLinks } from '../DailyReportSourceLinks';

test('document links carry the document label and open the same source', async () => {
  const sources = Array.from({ length: 3 }, (_, index) => ({
    ...reference,
    evidenceId: `synthetic-${index}`,
  }));
  const onOpen = jest.fn();
  const resolve = jest
    .fn()
    .mockResolvedValueOnce({
      status: 'current',
      sources,
      presentation: {
        statistics: [],
        directSources: [0, 1, 2],
        otherSources: [],
        documentLabels: [
          'synthetic-daily-checkup.pdf · 검사일 미확인',
          'synthetic-daily-checkup.pdf · 검사일 미확인 · 1쪽',
          undefined,
        ],
      },
    })
    .mockResolvedValueOnce({ status: 'current', sources });
  await render(
    <DailyReportSourceLinks
      identity={createDailyReportIdentity('2035-01-01', 'UTC')}
      revision={1}
      runId="synthetic-report"
      resolve={resolve}
      onOpen={onOpen}
      onStale={jest.fn()}
      testIDPrefix="report"
    />,
  );
  await fireEvent.press(screen.getByTestId('report-sources'));
  expect(
    screen.getByRole('button', {
      name: 'synthetic-daily-checkup.pdf · 검사일 미확인',
    }),
  ).toBeTruthy();
  expect(
    screen.getByRole('button', {
      name: 'synthetic-daily-checkup.pdf · 검사일 미확인 · 1쪽',
    }),
  ).toBeTruthy();
  expect(screen.getByRole('button', { name: '기록 출처 3 열기' })).toBeTruthy();
  await fireEvent.press(screen.getByTestId('report-individual-member-1'));
  expect(onOpen).toHaveBeenCalledWith(sources[1]);
});

test('in a conversation, a long document label wraps so its exam date and page stay visible', async () => {
  const label = `${'synthetic-very-long-imported-checkup-document-name-'.repeat(3)}.pdf · 검사일 2035-01-01 · 12쪽`;
  const sources = [0, 1].map(index => ({
    ...reference,
    evidenceId: `synthetic-${index}`,
  }));
  const resolve = jest.fn().mockResolvedValue({
    status: 'current',
    sources,
    presentation: {
      statistics: [],
      directSources: [0, 1],
      otherSources: [],
      documentLabels: [label, undefined],
    },
  });
  await render(
    <DailyReportSourceLinks
      identity={createDailyReportIdentity('2035-01-01', 'UTC')}
      revision={1}
      runId="synthetic-report"
      resolve={resolve}
      onOpen={jest.fn()}
      onStale={jest.fn()}
      transcript
      testIDPrefix="report"
    />,
  );
  // Before sources load, the single control keeps the sideways strip.
  expect(screen.getByTestId('report-citation-strip').props.horizontal).toBe(
    true,
  );
  await fireEvent.press(screen.getByTestId('report-sources'));
  const caption = screen.getByText(label);
  expect(caption.props.numberOfLines).toBeUndefined();
  expect(caption.props.children).toContain('검사일 2035-01-01 · 12쪽');
  // The pills wrap onto further lines rather than scroll sideways.
  expect(
    screen.getByTestId('report-citation-strip').props.horizontal,
  ).toBeUndefined();
  // A numbered link without a document label stays one line.
  expect(screen.getByText('기록 출처 2 열기').props.numberOfLines).toBe(1);
});
