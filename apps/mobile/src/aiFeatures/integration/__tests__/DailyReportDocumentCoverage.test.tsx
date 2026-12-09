// The imported-document source card of the Daily Summary names the source and
// each reason a document was left out or cut, instead of generic copy.
import { fireEvent, render } from '@testing-library/react-native';
import type { DailyReportSourceCoverage } from '@orot/domain';
import { DailyReportCoverage } from '../DailyReportCoverage';
import {
  limitationLabel,
  sourceLabel,
} from '../dailyReportCoveragePresentation';

jest.mock('../../../layout/AppSymbol', () => ({ AppSymbol: () => null }));

const reasons = {
  documents_outside_day:
    '검사일도 가져온 날도 이 날짜가 아닌 문서는 반영하지 않았어요.',
  exam_date_unknown:
    '검사일이 확인되지 않은 문서도 이 날 가져와서 반영했어요. 최근 검사가 아닐 수 있으니 출처에서 문서를 확인해 주세요.',
  document_text_unavailable: '글자를 읽지 못한 문서는 반영하지 않았어요.',
  document_excerpts_omitted: '문서나 발췌가 많아 일부만 반영했어요.',
};

test('document source and reasons have their own copy', () => {
  expect(sourceLabel('medical_document')).toBe('가져온 문서');
  for (const [code, text] of Object.entries(reasons))
    expect(limitationLabel(code)).toBe(text);
  expect(limitationLabel('unknown_new_code')).toBe(
    '자료에 추가 제한이 있어요.',
  );
});

test('a partial document card lists every reason once', async () => {
  const item: DailyReportSourceCoverage = {
    source: 'medical_document',
    status: 'partial',
    limitationCodes: Object.keys(reasons),
  };
  const view = await render(
    <DailyReportCoverage coverage={[item]} timeZone="Asia/Seoul" />,
  );
  expect(view.getByText('가져온 문서')).toBeTruthy();
  expect(view.queryByText('기타 자료')).toBeNull();
  expect(view.getByText('일부만 포함')).toBeTruthy();
  await fireEvent.press(
    view.getByRole('button', { name: '가져온 문서: 제한과 확인 시각 보기' }),
  );
  for (const text of Object.values(reasons))
    expect(view.getAllByText(text)).toHaveLength(1);
  expect(view.queryByText('자료에 추가 제한이 있어요.')).toBeNull();
});

test('documents of other days and an unconfirmed exam date stay ordinary', async () => {
  const item: DailyReportSourceCoverage = {
    source: 'medical_document',
    status: 'available',
    limitationCodes: ['documents_outside_day', 'exam_date_unknown'],
  };
  const view = await render(
    <DailyReportCoverage coverage={[item]} timeZone="Asia/Seoul" />,
  );
  expect(view.queryByText('일부만 포함')).toBeNull();
  await fireEvent.press(
    view.getByRole('button', { name: '가져온 문서: 제한과 확인 시각 보기' }),
  );
  expect(view.getByText(reasons.documents_outside_day)).toBeTruthy();
  expect(view.getByText(reasons.exam_date_unknown)).toBeTruthy();
});
