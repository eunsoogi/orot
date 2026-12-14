import { summaryProseForDisplay } from '../summaryPartialEvidence';

test('hides only the old app-authored partial-day appendix without altering source dates or prose', () => {
  const standalone = '사용자가 쓴 문장: 일부 날짜는 하루 중 일부만 포함.';
  const historical =
    '집계 기간 2026-01-02 ~ 2026-01-03 (Asia/Seoul) · 일부 날짜는 하루 중 일부만 포함.';
  expect(summaryProseForDisplay(`${historical}\n${standalone}`)).toBe(
    `집계 기간 2026-01-02 ~ 2026-01-03 (Asia/Seoul).\n${standalone}`,
  );
  expect(summaryProseForDisplay(standalone)).toBe(standalone);
});
