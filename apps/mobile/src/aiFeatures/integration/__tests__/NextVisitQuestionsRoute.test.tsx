import '../../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import {
  NavigationContentFrameContext,
  type NavigationContentFrame,
} from '../../../navigation/navigationContentFrame';
import type { EvidenceItem } from '@orot/agent-runtime';
import { createAppleSelectionOption } from '../../../providers/selection/options';
import type { ProviderSelection } from '../../../providers/selection';
import type { VisitQuestionEvidenceItem } from '../../../agent/visitQuestions/taskContract';
import type { NextVisitQuestionsRouteProps } from '../NextVisitQuestionsRoute';
import { NextVisitQuestionsRoute } from '../NextVisitQuestionsRoute';
import type { VisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';

const option = createAppleSelectionOption('available', 4096);
const selection: ProviderSelection = {
  providerId: option.provider.id,
  modelId: option.modelId,
};
const appointment = {
  id: 'synthetic-visit-1',
  effectiveAt: '2035-06-02T09:30:00.000Z',
  recordedAt: '2035-01-01T00:00:00.000Z',
  ingestedAt: '2035-01-01T00:00:00.000Z',
  provenance: { origin: 'user_reported' as const, sourceRecordIds: [] },
  reviewState: { status: 'unreviewed' as const },
  status: 'scheduled' as const,
  calendarEventIdentifier: 'synthetic-calendar-event',
  calendarEventSnapshot: {
    title: '합성 예약',
    timeZoneIdentifier: 'Asia/Seoul',
    isAllDay: false,
    occurrenceDate: null,
    isDetached: false,
    recurrenceRules: [],
  },
};
const citation: VisitQuestionEvidenceItem = {
  sourceKind: 'personal_record',
  sourceId: 'synthetic-source-1',
  sourceRevision: 'source-revision-1',
  evidenceId: 'synthetic-evidence-1',
  evidenceRevision: 'evidence-revision-1',
  locator: { kind: 'evidence_span', evidenceSpanId: 'synthetic-evidence-1' },
  effectiveTime: '2035-05-20T09:00:00.000Z',
  reviewState: 'reviewed',
  content: '합성 건강 기록의 근거 문장',
};
const reviewedQuestion = {
  questionText: '최근 증상 변화를 어떻게 정리할까요?',
  rationale: '기록된 변화의 시점을 의료진과 확인합니다.',
  priority: 'routine' as const,
  citations: [citation],
};

test('renders the visit route with selected AI, generation, source, and save actions', async () => {
  // Synthetic operation results verify screen wiring; production data adapters are tested separately.
  const validateSource = jest.fn(async () => true);
  // The context of the save does not know the citations of a kept question.
  const validateAfterSave = jest.fn(async () => false);
  const save = jest.fn(
    async (input: Parameters<VisitQuestionRouteOperations['save']>[0]) => ({
      questions: input.questions,
      caveats: input.caveats,
      memoryStatus: 'saved' as const,
      validateSource: validateAfterSave,
    }),
  );
  const generate = jest.fn(async () => ({
    status: 'ready' as const,
    questions: [
      reviewedQuestion,
      {
        ...reviewedQuestion,
        questionText: '복용 기록의 시점을 어떻게 확인할까요?',
      },
      { ...reviewedQuestion, questionText: '추가로 확인할 자료가 있을까요?' },
    ],
    caveats: ['conflicting_records' as const],
    validateSource,
  }));
  const operations: VisitQuestionRouteOperations = {
    loadAppointment: jest.fn(async () => appointment),
    generate,
    save,
  };
  const resolveSelectedAi = jest.fn(async () => ({
    status: 'ready' as const,
    selection,
    option,
    provider: option.provider,
    modelId: option.modelId,
    recipient: '기기 안의 Apple Intelligence',
    remoteProcessing: false,
  }));
  const confirmConsent = jest.fn(async () => true);
  const onOpenSource = jest.fn();
  const registeredSource: EvidenceItem = {
    ...citation,
    sourceId: 's1',
    evidenceId: 'e1',
  };
  const registerVisitQuestionSource = jest.fn(
    (
      _reference: VisitQuestionEvidenceItem,
      _validate: (signal: AbortSignal) => Promise<boolean>,
    ) => registeredSource,
  );
  const props: NextVisitQuestionsRouteProps = {
    onBack: jest.fn(),
    onOpenProviderSelection: jest.fn(),
    onOpenSource,
    onRouteStateChange: jest.fn(),
    resolveSelectedAi,
    confirmConsent,
    resolveSource: jest.fn(() => undefined),
    registerVisitQuestionSource,
    selectedAiRevision: 0,
    loadSavedVisitQuestions: jest.fn(async appointmentId => ({
      status: 'ready' as const,
      appointmentId,
      questions: [],
      caveats: [] as const,
      restorationNotice: '이전 생성 경고는 저장되지 않았습니다.',
    })),
    operations,
  };

  const windowFrame = { x: 0, y: 0, width: 466, height: 678 };
  const right: NavigationContentFrame = {
    side: 'right',
    windowFrame,
    viewportFrame: windowFrame,
    availableContentFrame: { ...windowFrame, width: 382 },
    navigationFrame: { x: 406, y: 174, width: 48, height: 270 },
    reservedRegions: [],
  };
  const route = (frame: NavigationContentFrame) => (
    <NavigationContentFrameContext.Provider value={frame}>
      <NextVisitQuestionsRoute {...props} />
    </NavigationContentFrameContext.Provider>
  );
  const view = await render(route(right));
  await waitFor(() => expect(screen.getByText('합성 예약')).toBeTruthy());
  await waitFor(() =>
    expect(screen.getByTestId('next-visit-provider-select')).toHaveTextContent(
      /Apple Intelligence/u,
    ),
  );
  const scroll = () => screen.getByTestId('next-visit-questions-scroll');
  const layout = async (width: number) => {
    const owner = screen.queryByTestId('next-visit-scroll-owner');
    if (owner)
      await fireEvent(owner, 'layout', {
        persist: () => {},
        nativeEvent: { layout: { x: 0, y: 0, width, height: 500 } },
      });
  };
  const margin = () => StyleSheet.flatten(scroll().props.style).marginRight;
  await layout(382);
  expect(margin()).toBe(-84);
  expect(
    StyleSheet.flatten(scroll().props.contentContainerStyle),
  ).toMatchObject({
    paddingRight: 108,
  });
  expect(scroll().props.scrollIndicatorInsets.right).toBe(0);
  expect(scroll().props.automaticallyAdjustKeyboardInsets).toBe(true);
  expect(scroll().props.keyboardDismissMode).toBe('on-drag');
  expect(scroll().props.keyboardShouldPersistTaps).toBe('handled');
  await layout(340); // A narrower adaptive parent never claims the physical edge.
  expect(margin()).toBeUndefined();
  await layout(382);
  await view.rerender(
    route({ ...right, viewportFrame: { ...windowFrame, width: 422 } }),
  );
  expect(margin()).toBeUndefined(); // Clipped window viewport.
  await view.rerender(route({ ...right, side: 'bottom' }));
  expect(margin()).toBeUndefined();
  await view.rerender(route(right));
  expect(margin()).toBe(-84);

  await fireEvent.press(screen.getByTestId('next-visit-generate'));
  await waitFor(() =>
    expect(screen.getByTestId('next-visit-review-list')).toBeTruthy(),
  );

  expect(generate).toHaveBeenCalledWith(
    expect.objectContaining({
      appointment,
      selectedAi: expect.objectContaining({ selection }),
      confirmConsent,
      signal: expect.anything(),
    }),
  );
  expect(props.onRouteStateChange).toHaveBeenLastCalledWith(
    expect.objectContaining({ hasUnsavedChanges: true, isSaving: false }),
  );

  await fireEvent.press(screen.getByTestId('next-visit-source-0-0'));
  expect(registerVisitQuestionSource).toHaveBeenCalledWith(
    citation,
    expect.any(Function),
  );
  expect(onOpenSource).toHaveBeenCalledWith(registeredSource);
  expect(screen.queryByTestId('next-visit-source-sheet')).toBeNull();

  await fireEvent.press(screen.getByTestId('next-visit-review-save'));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ appointment })),
  );
  await waitFor(() =>
    expect(screen.getByTestId('next-visit-save-message')).toHaveTextContent(
      '검토한 질문을 이 예약에 저장했어요.',
    ),
  );
  // A source that opened before the save still opens after it.
  await fireEvent.press(screen.getAllByTestId('next-visit-source-0-0')[0]!);
  expect(registerVisitQuestionSource).toHaveBeenCalledTimes(2);
  const [, validate] = registerVisitQuestionSource.mock.lastCall!;
  await expect(validate(new AbortController().signal)).resolves.toBe(true);
  expect(validateAfterSave).toHaveBeenCalledTimes(1);
  // The enclosing NavigationRouteAdapter owns the single guarded Back action.
  expect(screen.queryByTestId('next-visit-questions-back')).toBeNull();
  expect(props.onBack).not.toHaveBeenCalled();
});
