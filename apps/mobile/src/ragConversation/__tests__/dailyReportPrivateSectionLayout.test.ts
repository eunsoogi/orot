import { t } from '../../i18n';
import {
  parseDailyReportSections,
  withDailyReportSectionDisplay,
} from '../dailyReportSectionLayout';
import { parseConversationReport } from '../conversationReportTemplate';

test('legacy multiline saved Daily text is not rewritten by display metadata', () => {
  const legacy = [
    `# ${t('dailyReport.title')}`,
    '기존 머리말',
    `## ${t('dailyReport.focus.takeaway')}\n첫째 줄\n둘째 줄`,
    `## ${t('dailyReport.focus.observation')}\n따로 기록한 항목`,
  ].join('\n\n');
  const report = parseConversationReport(legacy);
  expect(report?.sections[0]?.content).toBe('첫째 줄\n둘째 줄');
  const existing = [{ title: '오늘의 핵심' }, { title: '함께 볼 기록' }];
  expect(withDailyReportSectionDisplay(report!, existing, () => false)).toEqual(
    report,
  );
});

test('the local paragraph can own its section when no prompt-visible body exists', () => {
  const report = {
    title: t('dailyReport.title'),
    introduction: '합성 읽기 범위',
    sections: [],
  };
  expect(
    withDailyReportSectionDisplay(
      report,
      [
        {
          title: '오늘의 핵심',
          localOnly: true,
          localParagraph: '실제 근거가 있는 합성 식단 요약',
        },
      ],
      () => false,
    ).sections,
  ).toEqual([
    {
      title: '오늘의 핵심',
      content: '실제 근거가 있는 합성 식단 요약',
    },
  ]);
});

test('new private layout cannot inject a section title or multiline paragraph', () => {
  const paragraph = { localOnly: true, localParagraph: '합성 식단 요약' };
  expect(
    parseDailyReportSections([{ ...paragraph, title: '임의 제목' }]),
  ).toBeUndefined();
  expect(
    parseDailyReportSections([
      {
        ...paragraph,
        title: t('dailyReport.focus.observation'),
        localParagraph: '첫 줄\n둘째 줄',
      },
    ]),
  ).toBeUndefined();
  expect(
    parseDailyReportSections([
      {
        title: t('dailyReport.focus.observation'),
        localOnly: true,
      },
    ]),
  ).toBeUndefined();
});
