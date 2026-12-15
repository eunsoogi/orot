import { screen, within } from '@testing-library/react-native';
import type { SavedVisitQuestionsLoadState } from '../src/aiFeatures/integration/savedVisitQuestions';

export function savedOverviewQuestions(
  appointmentId: string,
  texts: string[] = [],
): SavedVisitQuestionsLoadState {
  return {
    status: 'ready',
    appointmentId,
    caveats: [],
    restorationNotice: '',
    questions: texts.map((questionText, position) => ({
      identity: {
        id: `synthetic-${position}`,
        expectedRevision: 'fixture-revision',
      },
      questionText,
      position,
      rationale: '합성 질문',
      priority: 'routine',
      citations: [],
    })),
  };
}

export async function expectSavedVisitReadFailure() {
  const preview = within(
    await screen.findByTestId('overview-saved-visit-questions'),
  );
  expect(preview.getByRole('alert')).toBeVisible();
  expect(preview.queryByRole('button', { name: '다시 시도' })).toBeNull();
}
