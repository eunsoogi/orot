import '../testSupport/mockVisitSaveOwners';
import '../testSupport/mockVisitConversationRecords';
import { visitQuestionTexts } from '../testSupport/visitEarlierResultModel';
import {
  createVisitQuestionsBesideEarlierResults,
  earlierResultsBesideDrafts,
} from '../testSupport/visitEarlierResultScene';
import { pairRows } from '../../../../test-support/pairRows';

jest.setTimeout(30_000);
afterEach(() => jest.restoreAllMocks());

const routes = ['on-device', 'anthropic-api', 'account'] as const;
const unverified =
  '만든 질문을 기록과 맞춰 확인하지 못해 표시하지 않았어요. 다시 시도해 주세요.';
const savedText =
  '이 기간에 관찰된 기록의 변화를 다음 진료에서 어떻게 확인할까요?';

test.each(
  pairRows(
    [
      { earlier: 8, read: 8 },
      { earlier: 9, read: 9 },
      { earlier: 9, read: 8, pages: 1 },
      { earlier: 25, read: 25 },
      { earlier: 50, read: 50 },
    ].flatMap(row => [false, true].map(saved => ({ ...row, saved }))),
    routes,
  ).map(([row, model]) => ({ ...row, model })),
)(
  'Visit Questions on the $model route drafts beside a sent photo with $read of $earlier earlier results read, saved=$saved',
  async ({ model, earlier, read, pages, saved }) => {
    const result = await createVisitQuestionsBesideEarlierResults({
      model,
      rows: { earlier, photo: true },
      pages,
      saved,
    });
    expect(earlierResultsBesideDrafts(result.outcome)).toEqual([read]);
    expect(result.unread).toBe(0);
    expect(result.card).toContain(visitQuestionTexts.photo);
    expect(result.card).not.toContain(unverified);
    expect(result.card.includes(savedText)).toBe(saved);
  },
);
