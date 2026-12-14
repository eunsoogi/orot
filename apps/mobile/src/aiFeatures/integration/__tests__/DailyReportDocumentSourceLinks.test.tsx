// Saved Daily Summary source links show a cited document's name, exam date
// and page; other links keep their numbered copy. Synthetic data only.
import { createDailyReportIdentity } from '@orot/domain';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../../i18n';
import { reference } from '../../../diseaseHypotheses/taskTestSupport';
import type { DailyReportCitationPresentation } from '../dailyReportCitationPresentation';
import { DailyReportSourceLinks } from '../DailyReportSourceLinks';

const NAME = 'synthetic-daily-checkup.pdf';

function syntheticSources(length: number) {
  return Array.from({ length }, (_, index) => ({
    ...reference,
    evidenceId: `synthetic-${index}`,
  }));
}

async function renderLinks(
  presentation: DailyReportCitationPresentation,
  options: { transcript?: boolean; onOpen?: jest.Mock } = {},
) {
  const sources = syntheticSources(
    presentation.directSources.length + presentation.otherSources.length,
  );
  const resolve = jest
    .fn()
    .mockResolvedValueOnce({ status: 'current', sources, presentation })
    .mockResolvedValueOnce({ status: 'current', sources });
  await render(
    <DailyReportSourceLinks
      identity={createDailyReportIdentity('2035-01-01', 'UTC')}
      revision={1}
      runId="synthetic-report"
      resolve={resolve}
      onOpen={options.onOpen ?? jest.fn()}
      onStale={jest.fn()}
      transcript={options.transcript}
      testIDPrefix="report"
    />,
  );
  return sources;
}

test('document links show the label, are announced as an open action, and open the same source', async () => {
  const onOpen = jest.fn();
  const sources = await renderLinks(
    {
      statistics: [],
      directSources: [0, 1, 2],
      otherSources: [],
      documentLabels: [
        [NAME, '검사일 미확인'],
        [NAME, '검사일 미확인', '1쪽'],
        undefined,
      ],
    },
    { onOpen },
  );
  await fireEvent.press(screen.getByTestId('report-sources'));
  expect(screen.getByText(`${NAME} · 검사일 미확인 · 1쪽`)).toBeTruthy();
  // The separator is not read aloud, and the button names its action.
  expect(
    screen.getByRole('button', { name: `출처 열기, ${NAME}, 검사일 미확인` }),
  ).toBeTruthy();
  expect(
    screen.getByRole('button', {
      name: `출처 열기, ${NAME}, 검사일 미확인, 1쪽`,
    }),
  ).toBeTruthy();
  expect(screen.queryByTestId('report-sources')).toBeNull();
  expect(screen.queryByRole('button', { name: '기록 출처 3 열기' })).toBeNull();
  await fireEvent.press(
    screen.getByRole('button', {
      name: t('ragConversation.conversation.moreEvidence', { count: 1 }),
    }),
  );
  expect(screen.getByRole('button', { name: '기록 출처 3 열기' })).toBeTruthy();
  await fireEvent.press(screen.getByTestId('report-individual-member-1'));
  expect(onOpen).toHaveBeenCalledWith(sources[1]);
});

test('a label follows its source, not its place on screen, and repeats use the on-screen number', async () => {
  // Display order differs from source order, so source index and position differ.
  await renderLinks({
    statistics: [],
    directSources: [3, 2, 0, 1],
    otherSources: [],
    documentLabels: [
      [NAME, '검사일 2034-12-20'],
      undefined,
      [NAME, '검사일 2034-12-20', '1쪽'],
      [NAME, '검사일 2034-12-20', '1쪽'],
    ],
  });
  await fireEvent.press(screen.getByTestId('report-sources'));
  await fireEvent.press(
    screen.getByRole('button', {
      name: t('ragConversation.conversation.moreEvidence', { count: 2 }),
    }),
  );
  const shown = [0, 1, 2, 3].map(
    position =>
      screen.getByTestId(`report-individual-member-${position}`).props
        .accessibilityLabel,
  );
  expect(shown).toEqual([
    `출처 열기, ${NAME}, 검사일 2034-12-20, 1쪽, 출처 1`,
    `출처 열기, ${NAME}, 검사일 2034-12-20, 1쪽, 출처 2`,
    `출처 열기, ${NAME}, 검사일 2034-12-20`,
    '기록 출처 4 열기',
  ]);
  expect(
    screen.getByText(`${NAME} · 검사일 2034-12-20 · 1쪽 · 출처 2`),
  ).toBeTruthy();
});

test('in a conversation, a long document label wraps so its exam date and page stay visible', async () => {
  const title = `${'synthetic-very-long-imported-checkup-document-name-'.repeat(3)}.pdf`;
  await renderLinks(
    {
      statistics: [],
      directSources: [0, 1],
      otherSources: [],
      documentLabels: [[title, '검사일 2035-01-01', '12쪽'], undefined],
    },
    { transcript: true },
  );
  // Before sources load, the single control keeps the sideways strip.
  expect(screen.getByTestId('report-citation-strip').props.horizontal).toBe(
    true,
  );
  await fireEvent.press(screen.getByTestId('report-sources'));
  const caption = screen.getByText(`${title} · 검사일 2035-01-01 · 12쪽`);
  expect(caption.props.numberOfLines).toBeUndefined();
  // The pills wrap onto further lines rather than scroll sideways.
  expect(
    screen.getByTestId('report-citation-strip').props.horizontal,
  ).toBeUndefined();
  // A numbered link without a document label stays one line.
  expect(screen.getByText('기록 출처 2 열기').props.numberOfLines).toBe(1);
});

test('in a conversation, a report without document labels keeps the one-line strip after its sources load', async () => {
  await renderLinks(
    { statistics: [], directSources: [0, 1], otherSources: [] },
    { transcript: true },
  );
  await fireEvent.press(screen.getByTestId('report-sources'));
  expect(screen.getByText('기록 출처 2 열기').props.numberOfLines).toBe(1);
  expect(screen.getByTestId('report-citation-strip').props.horizontal).toBe(
    true,
  );
});
