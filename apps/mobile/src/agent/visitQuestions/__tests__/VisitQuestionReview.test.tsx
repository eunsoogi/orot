import { fireEvent, render, screen } from '@testing-library/react-native';
import { appRadii } from '../../../layout/appRadii';
import { t } from '../../../i18n';
import type {
  VisitQuestionCandidate,
  VisitQuestionEvidenceItem,
} from '../taskContract';
import { VisitQuestionReview } from '../VisitQuestionReview';

const evidence: VisitQuestionEvidenceItem = {
  sourceKind: 'personal_record',
  sourceId: 'source-1',
  sourceRevision: 'revision-1',
  evidenceId: 'span-1',
  evidenceRevision: 'evidence-revision-1',
  locator: { kind: 'text_range', startOffset: 0, endOffset: 16 },
  effectiveTime: '2026-10-01T00:00:00Z',
  reviewState: 'reviewed' as const,
  content: 'Synthetic reviewed evidence',
};

const questions: readonly VisitQuestionCandidate[] = [
  {
    questionText: '이 기록을 진료에서 어떻게 확인하면 좋을까요?',
    rationale: '최근 기록을 의료진과 함께 확인할 수 있어요.',
    priority: 'routine',
    citations: [evidence],
  },
  {
    questionText: '이 결과의 의미를 어떻게 이해하면 좋을까요?',
    rationale: '검사 결과를 의료진에게 직접 물어볼 수 있어요.',
    priority: 'important',
    citations: [evidence],
  },
];

describe('VisitQuestionReview', () => {
  it('lets the user edit, reprioritize, reorder, and confirm a source-linked list', async () => {
    const onConfirm = jest.fn();
    await render(
      <VisitQuestionReview
        appointmentLabel="Synthetic outpatient visit · 2026-11-01"
        memoryStatus="no_matching_current_memory"
        questions={questions}
        onConfirm={onConfirm}
      />,
    );

    expect(screen.getAllByText('Synthetic reviewed evidence')).toHaveLength(2);
    const question = screen.getByLabelText('질문 1');
    const rationale = screen.getByLabelText(
      t('visitQuestions.review.question.rationale', { number: 1 }),
    );
    expect(
      screen.getByTestId('visit-question-prompt-field-0'),
    ).toContainElement(question);
    expect(
      screen.getByTestId('visit-question-rationale-field-0'),
    ).toContainElement(rationale);
    for (const id of [
      'visit-question-prompt-field-0',
      'visit-question-rationale-field-0',
    ]) {
      const field = screen.getByTestId(id);
      expect(field).toHaveStyle({ borderRadius: appRadii.full });
      expect(field).not.toHaveStyle({ borderWidth: 1 });
    }
    expect(question).toHaveProp('multiline', true);
    expect(rationale).toHaveProp('multiline', true);
    await fireEvent.changeText(rationale, '합성 근거의 새 문장입니다.');
    await fireEvent.changeText(
      screen.getByLabelText('질문 1'),
      '이 검사를 다음 진료에서 어떻게 확인하면 좋을까요? ',
    );
    await fireEvent.press(screen.getByTestId('visit-question-priority-0'));
    await fireEvent.press(screen.getByTestId('visit-question-move-down-0'));
    await fireEvent.press(screen.getByTestId('visit-question-confirm'));

    expect(onConfirm).toHaveBeenCalledWith([
      questions[1],
      {
        ...questions[0],
        questionText: '이 검사를 다음 진료에서 어떻게 확인하면 좋을까요?',
        priority: 'important',
        rationale: '합성 근거의 새 문장입니다.',
      },
    ]);
  });

  it('does not let an incomplete draft be saved', async () => {
    await render(
      <VisitQuestionReview
        appointmentLabel="Synthetic outpatient visit"
        questions={[{ ...questions[0]!, rationale: '' }]}
        onConfirm={jest.fn()}
      />,
    );

    expect(
      screen.getByTestId('visit-question-confirm').props.accessibilityState
        .disabled,
    ).toBe(true);
  });

  it('renders review copy and interpolated labels through the Korean catalog', async () => {
    await render(
      <VisitQuestionReview
        appointmentLabel="Synthetic outpatient visit"
        questions={questions}
        onConfirm={jest.fn()}
      />,
    );

    expect(screen.getByText(t('visitQuestions.review.title'))).toBeTruthy();
    expect(
      screen.getByLabelText(
        t('visitQuestions.review.question.label', { number: 1 }),
      ),
    ).toBeTruthy();
    expect(t('visitQuestions.review.question.moveUp', { number: 2 })).toBe(
      '질문 2 위로 이동',
    );
  });
});

test('removing a question from the draft and cancelling never saves the removal', async () => {
  const onConfirm = jest.fn();
  const onCancel = jest.fn();
  await render(
    <VisitQuestionReview
      appointmentLabel="Synthetic outpatient visit"
      memoryStatus="no_matching_current_memory"
      questions={questions}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />,
  );
  await fireEvent.press(screen.getByTestId('visit-question-remove-0'));
  await fireEvent.press(screen.getByTestId('visit-question-cancel'));
  expect(onCancel).toHaveBeenCalledTimes(1);
  expect(onConfirm).not.toHaveBeenCalled();
});
