import { fireEvent, render, screen } from '@testing-library/react-native';
import { syntheticDocumentVisitEvidence } from '../../medicalDocuments/testSupport/syntheticDocumentVisitEvidence';
import { NextVisitQuestionsScreen } from '../NextVisitQuestionsScreen';
import { appointment, makeProps, questions } from '../testSupport/fixtures';

const caveatId = 'next-visit-caveat-documents_exam_date_unknown';

test('the standalone review shows the undated imported document notice', async () => {
  const citation = await syntheticDocumentVisitEvidence();
  const props = makeProps({
    onGenerate: jest.fn(async () => ({
      status: 'ready' as const,
      questions: [{ ...questions[0]!, citations: [citation] }],
      caveats: ['conflicting_records' as const],
    })),
  });
  await render(<NextVisitQuestionsScreen {...props} />);
  expect(screen.queryByTestId(caveatId)).toBeNull();

  await fireEvent.press(screen.getByTestId('next-visit-generate'));
  const notice = await screen.findByTestId(caveatId);
  expect(notice).toHaveTextContent(
    /검사일이 확인되지 않은 문서 1건도 근거로 썼어요/u,
  );
  expect(screen.getByTestId('next-visit-review-list')).toContainElement(notice);
  expect(
    screen.getByTestId('next-visit-caveat-conflicting_records'),
  ).toBeTruthy();
});

test('the standalone saved list shows the persisted imported document notice without regenerating', async () => {
  const dock = makeProps({
    savedQuestions: {
      status: 'ready',
      appointmentId: appointment.id,
      questions: [
        {
          ...questions[0]!,
          citations: [],
          undatedDocumentIds: ['synthetic-imported-document'],
        },
      ],
      caveats: [],
    },
  });
  await render(<NextVisitQuestionsScreen {...dock} />);

  expect(await screen.findByTestId(caveatId)).toHaveTextContent(
    /검사일이 확인되지 않은 문서 1건도 근거로 썼어요/u,
  );
  expect(dock.onGenerate).not.toHaveBeenCalled();
});
