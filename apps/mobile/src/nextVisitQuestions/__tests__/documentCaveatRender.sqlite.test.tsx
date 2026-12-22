// Synthetic data only. The undated-document notice sits under the shown
// questions on each surface, is plain text, and is absent when nothing applies.
import { render, screen } from '@testing-library/react-native';
import { syntheticDocumentVisitEvidence } from '../../medicalDocuments/testSupport/syntheticDocumentVisitEvidence';
import { appointment } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { VisitDayQuestionsContent } from '../../routes/VisitDayQuestionsContent';
import { EvidenceCaveats } from '../EvidenceCaveats';
import { InlineVisitQuestionCard } from '../InlineVisitQuestionCard';
import { createInlineVisitReview } from '../inlineVisitReview';
import { questions, theme } from '../testSupport/fixtures';

const NOTICE =
  '검사일이 확인되지 않은 문서 1건도 근거로 썼어요. 최근 검사가 아닐 수 있으니 근거에서 문서를 확인해 주세요.';
const INLINE = 'inline-visit-document-caveat-documents_exam_date_unknown';

function position(id: string) {
  const at = JSON.stringify(screen.toJSON()).indexOf(`"testID":"${id}"`);
  expect(at).toBeGreaterThan(-1);
  return at;
}

async function undatedQuestion() {
  const item = await syntheticDocumentVisitEvidence();
  return { ...questions[0]!, citations: [item] };
}

const saved = (id: string, undatedDocumentIds?: string[]) => ({
  ...questions[1]!,
  identity: { id, expectedRevision: `${id}-revision` },
  ...(undatedDocumentIds ? { undatedDocumentIds } : {}),
});

async function renderInline(
  savedRows: ReturnType<typeof saved>[],
  candidates: (typeof questions)[number][],
  restorationNotice?: string,
) {
  let sequence = 0;
  await render(
    <InlineVisitQuestionCard
      state={createInlineVisitReview(
        'synthetic-document-caveat',
        savedRows,
        candidates,
        [],
        () => `synthetic-${++sequence}`,
      )}
      onChange={jest.fn()}
      onSave={jest.fn()}
      onOpenSource={jest.fn()}
      theme={theme}
      isSaving={false}
      restorationNotice={restorationNotice}
    />,
  );
}

test('the inline card puts the notice after the questions and before the restore notice and save', async () => {
  await renderInline([], [await undatedQuestion(), questions[1]!], '복원 안내');
  const notice = screen.getByTestId(INLINE);
  expect(notice).toHaveTextContent(NOTICE);
  expect(notice.props.accessibilityRole).toBe('text');
  expect(notice.props.numberOfLines).toBeUndefined();
  expect(notice).toHaveStyle({ color: theme.colors.textMuted });
  expect(position('next-visit-question-preview-1')).toBeLessThan(
    position(INLINE),
  );
  expect(position(INLINE)).toBeLessThan(
    position('inline-visit-restoration-notice'),
  );
  expect(position(INLINE)).toBeLessThan(position('inline-visit-save'));
});

test('new candidates speak for their own generation; saved rows only when alone', async () => {
  await renderInline([saved('saved-1', ['saved-document'])], [questions[0]!]);
  expect(screen.queryByTestId(INLINE)).toBeNull();
  await renderInline([saved('saved-1', ['saved-document'])], []);
  expect(screen.getByTestId(INLINE)).toHaveTextContent(NOTICE);
  // Saved before the mark existed: nothing is invented.
  await renderInline([saved('saved-1')], []);
  expect(screen.queryByTestId(INLINE)).toBeNull();
});

test('the saved preview shows the notice only for marked saved questions', async () => {
  const restored = (marks?: string[]) => ({
    appointmentId: appointment.id,
    questions: [
      {
        ...saved('saved-1', marks),
        position: 0,
        citations: [],
      },
    ],
    caveats: [],
    restorationNotice: '',
  });
  const id = 'visit-day-document-caveat-documents_exam_date_unknown';
  await render(
    <VisitDayQuestionsContent
      appointment={appointment as never}
      saved={restored(['saved-document']) as never}
      presentation="overview"
    />,
  );
  expect(screen.getByTestId(id)).toHaveTextContent(NOTICE);
  expect(screen.getByTestId(id).props.accessibilityRole).toBe('text');
  await render(
    <VisitDayQuestionsContent
      appointment={appointment as never}
      saved={restored() as never}
      presentation="overview"
    />,
  );
  expect(screen.queryByTestId(id)).toBeNull();
});

test('the standalone warning box lists the document notice first', async () => {
  const question = await undatedQuestion();
  await render(
    <EvidenceCaveats
      caveats={['incomplete_coverage']}
      questions={[question]}
      theme={theme}
    />,
  );
  const document = 'next-visit-caveat-documents_exam_date_unknown';
  expect(screen.getByTestId(document)).toHaveTextContent(NOTICE);
  expect(position(document)).toBeLessThan(
    position('next-visit-caveat-incomplete_coverage'),
  );
  await render(
    <EvidenceCaveats caveats={[]} questions={[question]} theme={theme} />,
  );
  expect(screen.getByTestId('next-visit-caveats')).toBeTruthy();
  await render(
    <EvidenceCaveats caveats={[]} questions={questions} theme={theme} />,
  );
  expect(screen.queryByTestId('next-visit-caveats')).toBeNull();
});
