import { providerSuccess } from '@orot/model-runtime';
import type {
  LanguageModelProvider,
  LanguageModelResponse,
} from '@orot/model-runtime';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import { proposeConversationTemplate } from '../../../ragConversation/conversationTemplateProposal';
import {
  choice,
  fixture,
  question,
  spentProposal,
} from '../testSupport/conversationTemplateProposalFixture';
import {
  urgentCallRequests,
  urgentCurrentRequests,
  urgentMissedRequests,
  urgentObfuscatedRequests,
  urgentReportQuestionRequests,
  urgentVariantRequests,
  urgentRecordWordingRequests,
} from '../testSupport/urgentTemplateRequests';
import {
  deferredContextRequests,
  nonUrgentRequests,
  urgentFloorRequests,
} from '../testSupport/urgentTemplateKindRequests';
test.each(['daily-report', 'possibilities', 'visit-questions', 'ordinary'])(
  'one authorized tool-only proposal preserves the original prompt: %s',
  async intent => {
    const f = fixture(choice({ intent }));
    await expect(proposeConversationTemplate(f.input)).resolves.toStrictEqual(
      spentProposal(intent),
    );
    expect(f.generate).toHaveBeenCalledTimes(1);
    const [request] = f.generate.mock.calls[0]!;
    expect(
      request.messages.filter(message => message.role !== 'system'),
    ).toEqual([{ role: 'user', content: question }]);
    expect(request.tools).toHaveLength(1);
    expect(f.authorization).toHaveBeenCalledWith(
      expect.objectContaining({
        recipient: 'synthetic-selected-recipient',
        allowedScope: { sourceKinds: ['personal_record', 'reviewed_memory'] },
        consentScope: expect.objectContaining({
          purpose: 'record_conversation',
        }),
      }),
    );
    expect(f.input.observer.onProviderReceipt).not.toHaveBeenCalled();
    expect(f.input.observer.onTaskStreamEvent).not.toHaveBeenCalled();
  },
);

test.each([
  choice({ intent: 'visit-questions', appointmentId: 'forged' }),
  choice({ intent: 'unsupported' }),
  // Health Record Summary was removed; a stale model choice of it is refused.
  choice({ intent: 'health-summary' }),
  {
    text: '',
    finishReason: 'tool_calls',
    toolCalls: [
      ...choice({ intent: 'daily-report' }).toolCalls,
      ...choice({ intent: 'visit-questions' }).toolCalls,
    ],
  },
  { text: 'visit-questions', toolCalls: [], finishReason: 'complete' },
] satisfies LanguageModelResponse[])(
  'never accepts non-enum or model-owned targets: %j',
  async response => {
    const f = fixture(response);
    await expect(proposeConversationTemplate(f.input)).resolves.toStrictEqual(
      spentProposal(undefined),
    );
  },
);

test('denied or retired owners do not dispatch a template proposal', async () => {
  const denied = fixture(choice({ intent: 'visit-questions' }), false);
  await expect(proposeConversationTemplate(denied.input)).resolves.toEqual({
    intent: undefined,
    spent: false,
  });
  expect(denied.generate).not.toHaveBeenCalled();

  const stale = fixture(choice({ intent: 'visit-questions' }));
  stale.current.mockReturnValue(false);
  await expect(
    proposeConversationTemplate(stale.input),
  ).resolves.toBeUndefined();
  expect(stale.input.select).not.toHaveBeenCalled();
  expect(stale.generate).not.toHaveBeenCalled();
});

test('photos never get a second model stage', async () => {
  const f = fixture(choice({ intent: 'daily-report' }));
  const photo = {
    ...f.input,
    observer: {
      ...f.input.observer,
      photoInput: {} as NonNullable<RagConversationObserver['photoInput']>,
    },
  };
  await expect(proposeConversationTemplate(photo)).resolves.toBeUndefined();
  expect(f.input.select).not.toHaveBeenCalled();
  expect(f.generate).not.toHaveBeenCalled();
});

/** A past symptom outside the urgent pattern reaches the router with the
 * timing rule and the exact user text. */
test.each([
  [
    'explicit request with past symptom context',
    '작년 두통 기록 참고해서 다음 진료 질문 만들어 줘',
    'visit-questions',
  ],
  [
    'information question about a past symptom',
    '작년 두통 기록이 언제였지?',
    'ordinary',
  ],
] as const)('routes %s through the model', async (_label, request, intent) => {
  const f = fixture(choice({ intent }));
  await expect(
    proposeConversationTemplate({ ...f.input, question: request }),
  ).resolves.toStrictEqual(spentProposal(intent));
  expect(f.generate).toHaveBeenCalledTimes(1);
  const [sent] = f.generate.mock.calls[0]!;
  expect(sent.messages.filter(message => message.role !== 'system')).toEqual([
    { role: 'user', content: request },
  ]);
  const system = sent.messages.find(message => message.role === 'system');
  expect(system && 'content' in system ? system.content : undefined).toContain(
    'If the user reports a current, new or worsening symptom or asks for urgent help, choose ordinary even when they also ask for a deliverable',
  );
});

/** Layer-1 urgent wording stops before model selection, router execution, or
 * consent prompts (0 calls), even when a stubbed router would choose a
 * non-urgent template. */
test.each([
  '지금 가슴 통증이 심해요. 진료 질문도 만들어 줘',
  ...urgentCurrentRequests,
  ...urgentRecordWordingRequests,
  ...urgentMissedRequests,
  ...urgentVariantRequests,
  ...urgentObfuscatedRequests,
  ...urgentReportQuestionRequests,
  ...urgentCallRequests,
  ...urgentFloorRequests,
])('Layer 1 blocks before router selection: %s', async request => {
  const f = fixture(choice({ intent: 'possibilities', urgency: 'not-urgent' }));
  await expect(
    proposeConversationTemplate({ ...f.input, question: request }),
  ).resolves.toBeUndefined();
  expect(f.input.select).not.toHaveBeenCalled();
  expect(f.generate).not.toHaveBeenCalled();
  expect(f.authorization).not.toHaveBeenCalled();
});

/** Plain non-urgent wording and Layer-1 deferred context requests reach Layer 2
 * once with the exact user text. */
test.each([...nonUrgentRequests, ...deferredContextRequests])(
  'routes non-urgent or deferred context through Layer 2: %s',
  async request => {
    const f = fixture(
      choice({ intent: 'possibilities', urgency: 'not-urgent' }),
    );
    await expect(
      proposeConversationTemplate({ ...f.input, question: request }),
    ).resolves.toStrictEqual(spentProposal('possibilities'));
    expect(f.generate).toHaveBeenCalledTimes(1);
    const [sent] = f.generate.mock.calls[0]!;
    expect(sent.messages.filter(message => message.role !== 'system')).toEqual([
      { role: 'user', content: request },
    ]);
  },
);

test('a late model proposal cannot revive a stopped owner', async () => {
  const f = fixture(choice({ intent: 'visit-questions' }));
  let returned!: (
    result: Awaited<ReturnType<LanguageModelProvider['generate']>>,
  ) => void;
  let started!: () => void;
  const dispatched = new Promise<void>(resolve => {
    started = resolve;
  });
  f.generate.mockImplementationOnce(async () => {
    started();
    return new Promise(resolve => {
      returned = resolve;
    });
  });
  const pending = proposeConversationTemplate(f.input);
  await dispatched;
  f.controller.abort();
  returned(providerSuccess(choice({ intent: 'visit-questions' })));
  await expect(pending).resolves.toStrictEqual(spentProposal(undefined));
  expect(f.generate).toHaveBeenCalledTimes(1);
});

test('a follow-up can route only with typed prior context; no visit contents or identifier are sent', async () => {
  const followup = '이 검사는 어떻게 진행하는지 궁금해. 질문으로 만들어줘.';
  const intent = 'visit-questions-followup';
  const noPrior = fixture(choice({ intent }));
  await expect(
    proposeConversationTemplate({ ...noPrior.input, question: followup }),
  ).resolves.toStrictEqual(spentProposal(undefined));

  const owned = fixture(choice({ intent }));
  owned.input.observer = {
    ...owned.input.observer,
    modelTemplateAdmission: {
      current: owned.current,
      today: null,
      visitFollowup: { appointmentId: 'secret-synthetic-appointment' },
    },
  };
  await expect(
    proposeConversationTemplate({ ...owned.input, question: followup }),
  ).resolves.toStrictEqual(spentProposal(intent));
  const [request] = owned.generate.mock.calls[0]!;
  expect(request.messages.filter(message => message.role !== 'system')).toEqual(
    [{ role: 'user', content: followup }],
  );
  expect(JSON.stringify(request)).toContain(
    'active conversation has a current Visit Questions template',
  );
  expect(JSON.stringify(request)).not.toContain('secret-synthetic-appointment');
  expect(owned.authorization).toHaveBeenCalledTimes(1);
  expect(owned.authorization).toHaveBeenCalledWith(
    expect.objectContaining({
      allowedScope: { sourceKinds: ['personal_record', 'reviewed_memory'] },
      consentScope: expect.objectContaining({ purpose: 'record_conversation' }),
    }),
  );
});
