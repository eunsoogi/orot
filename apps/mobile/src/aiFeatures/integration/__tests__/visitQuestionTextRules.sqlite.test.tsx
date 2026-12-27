import '../testSupport/mockVisitSaveOwners';
import { fireEvent, screen } from '@testing-library/react-native';
import {
  fixFirstLine,
  problemLines,
  saveButton,
  typeInto,
} from '../testSupport/visitQuestionSaveAssertions';
import { questionTexts } from '../testSupport/visitQuestionSaveRecords';
import { saveGeneratedVisitQuestions } from '../testSupport/visitQuestionSaveScene';
import { visitSaveSurfaces } from '../testSupport/visitQuestionSaveSurface';

const tooShort = '질문이 비어 있거나 너무 짧아요. 내용을 써 주세요.';
const noMark = '질문 끝에 물음표(?)를 넣어 주세요.';
const notKorean = '질문은 한국어로 써 주세요.';
const repeated = '다른 질문과 내용이 같아요. 한쪽을 고쳐 주세요.';
const reasonTooShort = '이유가 비어 있거나 너무 짧아요. 내용을 써 주세요.';

/** What a person can type, and the lines that name every broken rule. */
const rules = [
  ['text', `${'가'.repeat(300)}?`, ['질문이 300자를 넘었어요. 줄여 주세요.']],
  ['text', '   ', [tooShort]],
  ['text', '?', [tooShort]],
  ['text', '두통을 어떻게 설명할까요', [noMark]],
  ['text', '두통을 어떻게 설명할까요?.', [noMark]],
  ['text', 'How is my sleep?', [notKorean]],
  ['text', 'How is my sleep', [noMark, notKorean]],
  ['text', ` ${questionTexts[1]} `, [repeated]],
  ['rationale', '가'.repeat(401), ['이유가 400자를 넘었어요. 줄여 주세요.']],
  ['rationale', '', [reasonTooShort]],
  ['rationale', '가', [reasonTooShort]],
  ['rationale', 'To ask the doctor', ['이유는 한국어로 써 주세요.']],
] as const;
/** The same fields at the edge of each rule. */
const allowed = [
  ['text', `${'가'.repeat(299)}?`],
  ['text', '두통을 어떻게 설명할까요？'],
  ['rationale', '가'.repeat(400)],
  ['rationale', '이유'],
] as const;

describe.each(visitSaveSurfaces)('%s', surface => {
  const button = () => screen.getByTestId(saveButton(surface));

  test('names every broken rule under the question and saves once it is fixed', async () => {
    const reason = '최근 기록을 함께 볼 수 있어요.';
    const last = '두통을 어떻게 설명할까요？';
    const { rows } = await saveGeneratedVisitQuestions({
      ...{ surface, earlier: 0, cites: [[1], [2]] },
      async beforeSave() {
        for (const [field, value, lines] of rules) {
          await typeInto(field, 0, value);
          expect(problemLines(0)).toEqual(lines);
          expect(button()).toBeDisabled();
          expect(screen.getByText(fixFirstLine)).toBeVisible();
          await typeInto(field, 0, field === 'text' ? last : reason);
          expect(problemLines(0)).toEqual([]);
          expect(screen.queryByText(fixFirstLine)).toBeNull();
        }
        for (const [field, value] of allowed) {
          await typeInto(field, 0, value);
          expect(problemLines(0)).toEqual([]);
          expect(button()).toBeEnabled();
        }
        await typeInto('text', 0, last);
      },
    });
    expect(rows.map(row => row.questionText).sort()).toEqual(
      [last, questionTexts[1]!].sort(),
    );
  });
});

test.each(['At a Glance', 'Conversation'] as const)(
  '%s: a question that is not selected does not switch the save off',
  async surface => {
    const { rows } = await saveGeneratedVisitQuestions({
      ...{ surface, earlier: 0, cites: [[1], [2]] },
      async beforeSave() {
        await typeInto('text', 0, '');
        expect(screen.getByTestId('inline-visit-save')).toBeDisabled();
        await fireEvent.press(screen.getByTestId('inline-visit-select-0'));
        // Its own line stays, so the person knows before selecting it again.
        expect(problemLines(0)).toEqual([tooShort]);
        expect(screen.queryByText(fixFirstLine)).toBeNull();
      },
    });
    expect(rows.map(row => row.questionText)).toEqual([questionTexts[1]]);
  },
);
