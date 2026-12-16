import { createDailyReportIdentity } from '@orot/domain';
import { syntheticTemplateTransport } from '../testSupport/conversationTemplateTransportFixture';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import { createConversationSummaryIntegration } from '../conversationSummaryIntegration';
import { createConversationDailyReport } from '../conversationDailyReport';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { SelectedAiResolution } from '../provider';

jest.mock('../conversationDailyReport');

const today = createDailyReportIdentity('2035-01-02', 'Asia/Seoul');
const answer = {
  status: 'answer' as const,
  answer: 'Synthetic response',
  citations: [],
};
const intents = [
  'daily-report',
  'summary-request',
  'stale-summary-choice',
  'possibilities',
  'visit-questions',
  'ordinary',
  'nonmedical',
  'unsupported-capability',
  'changed-owner',
  'owner-recheck-stopped',
] as const;
const typed = {
  'daily-report': '오늘 하루 건강 기록으로 오늘의 보고서를 만들어 줘.',
  // Health Record Summary was removed: a summary request is an ordinary turn,
  // even when a stale model still answers with the retired choice.
  'summary-request': '내 건강 기록 요약해 줘',
  'stale-summary-choice': '내 건강 기록 요약해 줘',
  possibilities: '내 기록에서 살펴볼 질병 가능성을 따로 보고서로 만들어 줘.',
  'visit-questions': '내 다음 일정에 물어볼 질문 좀 준비해줘',
  ordinary: '근데 내 다음 일정이 뭐지? 같이 알려줘',
  nonmedical: '다음 팀 점심에서 물어볼 질문을 준비해줘.',
  'unsupported-capability': '내 건강 기록을 요약해서 보고서로 정리해 줘.',
  'changed-owner': '다음 진료에서 물어볼 질문을 준비해 줘.',
  'owner-recheck-stopped': '기록에서 최근 흐름을 알려 줘.',
} satisfies Record<(typeof intents)[number], string>;
const cases = (['chatgpt', 'apple'] as const).flatMap(adapter =>
  intents.map(intent => [adapter, intent] as const),
);
test.each(cases)(
  'the same template contract uses only selected %s on %s',
  async (adapter, intent) => {
    let ownerCurrent = true;
    let releaseRecheck!: (value: boolean) => void;
    const heldRecheck = new Promise<boolean>(
      resolve => (releaseRecheck = resolve),
    );
    const beforeDispatchStop = intent === 'owner-recheck-stopped';
    let beginRecheck!: () => void;
    const recheckStarted = new Promise<void>(resolve => {
      beginRecheck = resolve;
    });
    const recheck = jest.fn(async () => {
      beginRecheck();
      return beforeDispatchStop ? heldRecheck : true;
    });
    const native = syntheticTemplateTransport(
      adapter,
      intent === 'changed-owner'
        ? 'visit-questions'
        : beforeDispatchStop ||
            intent === 'nonmedical' ||
            intent === 'summary-request'
          ? 'ordinary'
          : intent === 'stale-summary-choice'
            ? 'health-summary'
            : intent,
      () => {
        if (intent === 'changed-owner') ownerCurrent = false;
      },
    );
    const supported = intent !== 'unsupported-capability';
    const provider = supported
      ? native.provider
      : {
          ...native.provider,
          generate: native.provider.generate.bind(native.provider),
          capabilities: { ...native.provider.capabilities, toolCalling: false },
        };
    const selected = {
      status: 'ready',
      selection: { providerId: provider.id, modelId: 'selected-model' },
      recipient: 'synthetic-recipient',
      remoteProcessing: adapter === 'chatgpt',
      modelId: 'selected-model',
      option: { provider } as Extract<
        SelectedAiResolution,
        { status: 'ready' }
      >['option'],
      provider,
    } as const;
    const daily = jest.fn(async () => answer);
    const visit = jest.fn(async () => answer);
    const rag = jest.fn(async () => answer);
    const dispatchCounts = () =>
      [daily, visit, rag].map(handler => handler.mock.calls.length);
    const authorize = jest.fn(async () => 'authorized' as const);
    jest.mocked(createConversationDailyReport).mockReturnValue(daily);
    const config: Parameters<typeof createConversationSummaryIntegration>[0] = {
      dailyReport: {} as never,
      dailyReportSources: {} as never,
      consent: { authorize },
      dependencies: {},
      loadData: jest.fn(async () => {
        throw new Error('Router must not read health data');
      }),
      selectedAi: async () => selected,
      registry: new LocalEvidenceReferenceRegistry(),
      sendRagMessage: rag,
      loadSavedVisitQuestions: jest.fn(),
    };
    const app = createConversationSummaryIntegration(config);
    const observer: RagConversationObserver = {
      inputOrigin: 'composer',
      templateProposalOwner: {
        providerId: provider.id,
        modelId: selected.modelId,
        current: () => ownerCurrent,
        recheck,
        watch: () => () => {},
      },
      modelTemplateAdmission: {
        current: () => true,
        today,
        prepareVisit: visit,
      },
      retentionRequestId: 'synthetic-request',
      onTaskStreamEvent: jest.fn(),
      onRetentionCandidate: jest.fn(),
    };
    const authored = typed[intent];
    const history = [
      {
        role: 'assistant' as const,
        content: 'This prior turn must not be sent by routing.',
      },
    ];
    if (beforeDispatchStop) {
      const controller = new AbortController();
      const result = app.sendRagMessage(
        authored,
        history,
        controller.signal,
        observer,
      );
      try {
        await recheckStarted;
        expect(recheck).toHaveBeenCalledTimes(1);
        expect(native.calls()).toBe(0);
        expect(rag).not.toHaveBeenCalled();
        controller.abort();
        await expect(result).resolves.toEqual({
          status: 'failure',
          kind: 'cancelled',
        });
        releaseRecheck(true);
        await new Promise<void>(resolve => setImmediate(resolve));
        expect(native.calls()).toBe(0);
        expect(rag).not.toHaveBeenCalled();
        expect(authorize).toHaveBeenCalledTimes(Number(adapter === 'chatgpt'));
        expect(observer.onTaskStreamEvent).not.toHaveBeenCalled();
      } finally {
        controller.abort();
        releaseRecheck(false);
      }
      return;
    }
    await expect(
      app.sendRagMessage(
        authored,
        history,
        new AbortController().signal,
        observer,
      ),
    ).resolves.toEqual(
      intent === 'changed-owner'
        ? { status: 'failure', kind: 'cancelled' }
        : answer,
    );
    if (intent === 'changed-owner') {
      expect(native.calls()).toBe(1);
      expect(dispatchCounts()).toEqual([0, 0, 0]);
      return;
    }
    expect(native.calls()).toBe(Number(supported));
    if (!supported) {
      expect(authorize).not.toHaveBeenCalled();
      expect(dispatchCounts()).toEqual([0, 0, 1]);
      expect(rag).toHaveBeenCalledWith(
        authored,
        history,
        expect.any(AbortSignal),
        observer,
        undefined,
      );
      return;
    }
    native.assertRequest(
      authored,
      intent === 'visit-questions'
        ? 'The user need not name the appointment or state its date'
        : undefined,
    );
    expect(authorize).toHaveBeenCalledTimes(Number(selected.remoteProcessing));
    expect(config.loadData).not.toHaveBeenCalled();
    expect(observer.onRetentionCandidate).not.toHaveBeenCalled();
    expect(observer.onTaskStreamEvent).not.toHaveBeenCalled();
    expect(dispatchCounts()).toEqual([
      Number(intent === 'daily-report'),
      Number(intent === 'visit-questions'),
      Number(
        intent === 'ordinary' ||
          intent === 'nonmedical' ||
          intent === 'summary-request' ||
          intent === 'stale-summary-choice' ||
          intent === 'possibilities',
      ),
    ]);
    if (intent === 'daily-report')
      expect(daily).toHaveBeenCalledWith(
        authored,
        today,
        expect.any(AbortSignal),
        expect.objectContaining({ suppressContextualOpening: true }),
        false,
      );
    if (intent === 'possibilities')
      expect(rag).toHaveBeenCalledWith(
        authored,
        history,
        expect.any(AbortSignal),
        expect.objectContaining({ suppressContextualOpening: true }),
        expect.objectContaining({ intent, typedPossibilityReport: true }),
      );
    if (
      intent === 'ordinary' ||
      intent === 'nonmedical' ||
      intent === 'summary-request'
    )
      expect(rag).toHaveBeenCalledWith(
        authored,
        history,
        expect.any(AbortSignal),
        adapter === 'apple'
          ? observer
          : expect.objectContaining({ suppressContextualOpening: true }),
        undefined,
      );
    // A summary request gets an ordinary answer with no template context.
    if (intent === 'stale-summary-choice')
      expect(rag).toHaveBeenCalledWith(
        authored,
        history,
        expect.any(AbortSignal),
        expect.anything(),
        undefined,
      );
  },
);
