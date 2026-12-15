import {
  appointment,
  candidate,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { generateConversationVisitQuestions } from '../conversationVisitQuestions';
import { createInlineVisitReview } from '../../../nextVisitQuestions/inlineVisitReview';
import type { SelectedAiResolution } from '../provider';
import type { VisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';

const selected = { status: 'ready' } as SelectedAiResolution;

test('uses the selected visit and submitted request when creating a review', async () => {
  const consent = {
    authorize: jest.fn(async () => 'authorized' as const),
    isAuthorizationCurrent: jest.fn(() => false),
  };
  const validateSource = jest.fn(async () => true);
  const loadAppointment = jest.fn(async () => appointment);
  const generate = jest.fn(async () => ({
    status: 'ready' as const,
    questions: [candidate],
    caveats: [],
    validateSource,
  }));
  const loadSaved = jest.fn(async () => ({
    status: 'ready' as const,
    appointmentId: appointment.id,
    questions: [],
    caveats: [] as const,
    restorationNotice: '',
  }));
  const result = await generateConversationVisitQuestions({
    ownerKey: 'session:turn',
    appointmentId: appointment.id,
    request: '편집한 요청',
    operations: {
      loadAppointment,
      generate,
    } as unknown as VisitQuestionRouteOperations,
    loadSaved,
    resolveSelectedAi: async () => selected,
    confirmConsent: async () => true,
    consent,
    isCurrentOwner: () => true,
    signal: new AbortController().signal,
  });
  expect(loadAppointment).toHaveBeenCalledWith(
    expect.any(String),
    appointment.id,
  );
  expect(generate).toHaveBeenCalledWith(
    expect.objectContaining({
      appointment,
      request: '편집한 요청',
      selectedAi: selected,
      consent,
    }),
  );
  expect(result.status).toBe('ready');
  if (result.status !== 'ready') throw new Error('expected review');
  expect(result.review.items[0]?.selected).toBe(false);
  expect(result.generation.validateSource).toBe(validateSource);
});

test('does not invoke the provider when the selected visit is absent', async () => {
  const resolveSelectedAi = jest.fn(async () => selected);
  const generate = jest.fn();
  const result = await generateConversationVisitQuestions({
    ownerKey: 'session:turn',
    appointmentId: 'missing',
    request: '요청',
    operations: {
      loadAppointment: async () => null,
      generate,
    } as unknown as VisitQuestionRouteOperations,
    loadSaved: jest.fn(),
    resolveSelectedAi,
    confirmConsent: async () => true,
    isCurrentOwner: () => true,
    signal: new AbortController().signal,
  });
  expect(result.status).toBe('no_appointment');
  expect(resolveSelectedAi).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
});

test('resolves the next confirmed visit for the generic conversation action', async () => {
  const loadAppointment = jest.fn(async () => appointment);
  const resolveSelectedAi = jest.fn(async () => selected);
  const result = await generateConversationVisitQuestions({
    ownerKey: 'session:turn',
    request: '요청',
    operations: {
      loadAppointment,
      generate: async () => ({
        status: 'ready',
        questions: [candidate],
        caveats: [],
        validateSource: async () => true,
      }),
    } as unknown as VisitQuestionRouteOperations,
    loadSaved: async () => ({
      status: 'ready',
      appointmentId: appointment.id,
      questions: [],
      caveats: [],
      restorationNotice: '',
    }),
    resolveSelectedAi,
    confirmConsent: async () => true,
    isCurrentOwner: () => true,
    signal: new AbortController().signal,
  });
  expect(result.status).toBe('ready');
  expect(loadAppointment).toHaveBeenCalledWith(expect.any(String), undefined);
  expect(resolveSelectedAi).toHaveBeenCalledTimes(1);
});

test('rejects regeneration after the appointment changes without replacing the draft', async () => {
  const review = createInlineVisitReview(
    'session:turn',
    [],
    [candidate],
    [],
    () => 'draft',
  );
  const generate = jest.fn();
  const result = await generateConversationVisitQuestions({
    ownerKey: 'session:turn',
    appointmentId: appointment.id,
    request: '요청',
    expectedAppointment: appointment,
    operations: {
      loadAppointment: async () => ({ ...appointment, clinicLabel: 'changed' }),
      generate,
    } as unknown as VisitQuestionRouteOperations,
    loadSaved: jest.fn(),
    resolveSelectedAi: async () => selected,
    confirmConsent: async () => true,
    isCurrentOwner: () => true,
    signal: new AbortController().signal,
  });
  expect(result.status).toBe('appointment_changed');
  expect(generate).not.toHaveBeenCalled();
  expect(review.items[0]?.question.identity?.id).toBe('draft');
});

test.each([undefined, 'deleted', ''])(
  'does not generate for an unavailable target %s',
  async appointmentId => {
    const loadAppointment = jest.fn(async () => null);
    const generate = jest.fn();
    const resolveSelectedAi = jest.fn(async () => selected);
    const result = await generateConversationVisitQuestions({
      ownerKey: 'session:missing',
      appointmentId,
      request: '요청',
      operations: {
        loadAppointment,
        generate,
      } as unknown as VisitQuestionRouteOperations,
      loadSaved: jest.fn(),
      resolveSelectedAi,
      confirmConsent: jest.fn(),
      isCurrentOwner: () => true,
      signal: new AbortController().signal,
    });
    expect(result.status).toBe('no_appointment');
    expect(loadAppointment).toHaveBeenCalledTimes(appointmentId === '' ? 0 : 1);
    expect(resolveSelectedAi).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  },
);

test('rejects a late automatic appointment lookup after cancellation', async () => {
  const controller = new AbortController();
  const resolveSelectedAi = jest.fn(async () => selected);
  const generate = jest.fn();
  const result = await generateConversationVisitQuestions({
    ownerKey: 'session:cancel',
    request: '요청',
    operations: {
      loadAppointment: async () => {
        controller.abort();
        return appointment;
      },
      generate,
    } as unknown as VisitQuestionRouteOperations,
    loadSaved: jest.fn(),
    resolveSelectedAi,
    confirmConsent: jest.fn(),
    isCurrentOwner: () => true,
    signal: controller.signal,
  });
  expect(result.status).toBe('cancelled');
  expect(resolveSelectedAi).not.toHaveBeenCalled();
  expect(generate).not.toHaveBeenCalled();
});

test('a newly earlier visit does not replace the appointment during an admitted preparation', async () => {
  let next = appointment;
  let entered!: () => void;
  let release!: () => void;
  const loading = new Promise<void>(resolve => {
    entered = resolve;
  });
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  const loadAppointment = jest.fn(async () => next);
  const generate = jest.fn(async () => ({
    status: 'ready' as const,
    questions: [candidate],
    caveats: [],
    validateSource: async () => true,
  }));
  const prepare = generateConversationVisitQuestions({
    ownerKey: 'same-owned-turn',
    request: '진료 질문을 준비해 주세요.',
    operations: {
      loadAppointment,
      generate,
    } as unknown as VisitQuestionRouteOperations,
    loadSaved: async appointmentId => {
      entered();
      await held;
      return {
        status: 'ready',
        appointmentId,
        questions: [],
        caveats: [],
        restorationNotice: '',
      };
    },
    resolveSelectedAi: async () => selected,
    confirmConsent: jest.fn(),
    isCurrentOwner: () => true,
    signal: new AbortController().signal,
  });
  await loading;
  next = {
    ...appointment,
    id: 'earlier-visit',
    effectiveAt: '2026-10-30T09:00:00+09:00',
  };
  release();
  expect(await prepare).toMatchObject({ status: 'ready', appointment });
  expect(loadAppointment).toHaveBeenCalledTimes(1);
  expect(generate.mock.calls[0]).toMatchObject([{ appointment }]);
});
