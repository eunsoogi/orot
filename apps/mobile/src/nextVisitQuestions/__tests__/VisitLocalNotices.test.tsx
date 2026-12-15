import { fireEvent, render, screen } from '@testing-library/react-native';
import { captureQuestionGeneration } from '../../agent/visitQuestions/generationMetadata';
import { savedGenerationNotices } from '../../aiFeatures/integration/savedVisitQuestionGeneration';
import { NextVisitQuestionsScreen } from '../NextVisitQuestionsScreen';
import {
  appointment,
  makeProps,
  questions,
  type Props,
} from '../testSupport/fixtures';

jest.setTimeout(15000);

// App-written lines about Conversation photos and meals the run did not use.
const localNotices = [
  '사진 1장(첨부 날짜 2026-12-01)을 반영하지 못했어요.',
  '식단 기록 1건은 전송 동의가 없어 반영하지 않았어요.',
];

test('generated notices stay through review, save and the saved list', async () => {
  const onGenerate = jest.fn(async () => ({
    status: 'ready' as const,
    questions,
    caveats: [],
    localNotices,
  }));
  const onSaveReviewedQuestions = jest.fn<
    ReturnType<Props['onSaveReviewedQuestions']>,
    Parameters<Props['onSaveReviewedQuestions']>
  >(async (_visit, reviewed, caveats, _expected, metadata) => ({
    questions: reviewed,
    caveats,
    ...(metadata?.localNotices ? { localNotices: metadata.localNotices } : {}),
    memoryStatus: 'saved',
  }));
  await render(
    <NextVisitQuestionsScreen
      {...makeProps({ onGenerate, onSaveReviewedQuestions })}
    />,
  );
  await fireEvent.press(screen.getByTestId('next-visit-generate'));
  await screen.findByTestId('next-visit-review-list');
  for (const line of localNotices) expect(screen.getByText(line)).toBeTruthy();
  await fireEvent.press(screen.getByTestId('next-visit-review-save'));
  expect(onSaveReviewedQuestions.mock.calls[0]![4]).toEqual({
    questionIds: questions.map(() => expect.any(String)),
    caveats: [],
    localNotices,
  });
  await screen.findByTestId('next-visit-saved-list');
  for (const line of localNotices) expect(screen.getByText(line)).toBeTruthy();
});

test('reloaded saved notices are shown and kept when the list is edited', async () => {
  await render(
    <NextVisitQuestionsScreen
      {...makeProps({
        savedQuestions: {
          status: 'ready',
          appointmentId: appointment.id,
          questions,
          caveats: [],
          localNotices,
        },
      })}
    />,
  );
  expect(screen.getByTestId('next-visit-local-notice-0')).toHaveTextContent(
    localNotices[0]!,
  );
  await fireEvent.press(screen.getByTestId('next-visit-saved-edit'));
  expect(screen.getByTestId('next-visit-review-list')).toBeTruthy();
  for (const line of localNotices) expect(screen.getByText(line)).toBeTruthy();
});

test('a saved generation keeps its notices; one saved before them reads none', async () => {
  const [question] = questions;
  const generation = await captureQuestionGeneration(
    { ...question!, citations: [] } as never,
    [],
    localNotices,
  );
  expect(generation.notices).toEqual(localNotices);
  const row = (value: unknown) => ({ generation: value }) as never;
  expect(
    savedGenerationNotices([
      row(generation),
      row(generation),
      row({ ...generation, notices: undefined }),
    ]),
  ).toEqual(localNotices);
});
