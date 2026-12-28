import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { Appointment } from '@orot/domain';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import type { SelectedAiResolution } from '../provider';
import { useNextVisitQuestionsRoute } from '../useNextVisitQuestionsRoute';
import type { NextVisitQuestionsRouteProps } from '../NextVisitQuestionsRoute.types';

jest.mock('../visitQuestionsContextLoader', () => ({
  loadVisitQuestionsContext: async () =>
    require('../../../agent/visitQuestions/localContext'),
}));

jest.mock('../../../agent/visitQuestions/localContext', () => ({
  prepareUpcomingVisitQuestionContext: jest.fn(),
}));
jest.mock('../../../agent/visitQuestions/workflow', () => ({
  runVisitQuestionWorkflow: jest.fn(),
}));

const option = createAppleSelectionOption('available', 4096);
const selection = { providerId: option.provider.id, modelId: option.modelId };
const ready: Extract<SelectedAiResolution, { status: 'ready' }> = {
  status: 'ready',
  option,
  provider: option.provider,
  selection,
  modelId: selection.modelId,
  recipient: 'device',
  remoteProcessing: false,
};
// The route only forwards this appointment during the cancellation boundary under test.
const appointment = { id: 'synthetic-visit' } as Appointment;

// Regression check moved from the independent QA reproduction of bafc5307.
test('the visit screen keeps photo and meal omission lines for review', async () => {
  const localNotices = ['사진 1장 누락', '식단 기록 1건 누락'];
  const generate = jest.fn(async () => ({
    status: 'ready',
    questions: [{ text: '합성' }],
    caveats: [],
    validateSource: jest.fn(),
    localNotices,
  }));
  const resolveSelectedAi = async () => ready;
  const props: NextVisitQuestionsRouteProps = {
    onBack: jest.fn(),
    onOpenProviderSelection: jest.fn(),
    onOpenSource: jest.fn(),
    onRouteStateChange: jest.fn(),
    resolveSelectedAi,
    confirmConsent: async () => true,
    resolveSource: () => undefined,
    registerVisitQuestionSource: jest.fn(),
    selectedAiRevision: 0,
    loadSavedVisitQuestions: async () => ({
      status: 'ready',
      appointmentId: appointment.id,
      questions: [],
      caveats: [],
      restorationNotice: '',
    }),
    operations: {
      loadAppointment: async () => null,
      generate: generate as never,
      save: jest.fn(),
    },
  };
  const { result } = await renderHook(() => useNextVisitQuestionsRoute(props));
  await waitFor(() => expect(result.current.provider.status).toBe('available'));
  const controller = new AbortController();
  let out: Awaited<ReturnType<typeof result.current.onGenerate>> | undefined;
  await act(async () => {
    out = await result.current.onGenerate(
      appointment,
      selection,
      controller.signal,
    );
  });
  expect(out).toMatchObject({ status: 'ready', localNotices });
});
