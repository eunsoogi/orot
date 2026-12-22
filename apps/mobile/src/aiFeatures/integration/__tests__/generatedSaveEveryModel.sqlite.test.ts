import {
  displayedOriginal,
  storedSaveOriginal,
  type StoredSaveOriginal,
} from '../../../conversationTools/testSupport/storedSaveOriginals';
import { AppState, type AppStateStatus } from 'react-native';
import { providerSuccess } from '@orot/model-runtime';
import {
  generatedSaveDeclarations,
  type GeneratedSaveToolId,
} from '../../../conversationTools/generatedSaveDeclarations';
import { retainedHistoryTurns } from '../../../ragConversation/conversationHistoryPayload';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import { captureGeneratedBookmarks } from '../../../ragConversation/semanticReportBookmarkSender';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { t } from '../../../i18n';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createRagConversationService } from '../ragConversationService';
import { apple, localData } from '../testSupport/featureServiceFixtures';

let phase: AppStateStatus;
beforeAll(() => {
  phase = AppState.currentState;
  AppState.currentState = 'active';
});
afterAll(() => {
  AppState.currentState = phase;
});

const tools = generatedSaveDeclarations.map(({ name }) => name);
const question = 'Could you keep the preceding one for next time?';

/** A typed request through the shipping service, with a synthetic remote
 * model that only names the save and its opaque target. */
async function typedSave(
  tool: GeneratedSaveToolId,
  providerId: string,
  options: {
    request?: string;
    nothingStored?: boolean;
    /** Runs after the save was offered and before it is written. */
    meanwhile?: (
      original: StoredSaveOriginal,
      view: ReturnType<typeof displayedOriginal>,
      retireRun: () => void,
    ) => unknown;
    approve?: boolean;
  } = {},
) {
  const original = await storedSaveOriginal(tool);
  const { storage, session } = original;
  try {
    const view = displayedOriginal(original);
    if (options.nothingStored) view.show([]);
    const request = {
      id: 'current-request',
      question: options.request ?? question,
      createdAt: '2035-02-01T00:00:00.000Z',
    };
    await storage.startRequest({
      ...request,
      sessionId: session.id,
      sessionVersion: session.version,
    });
    const { parameters } = generatedSaveDeclarations.find(
      ({ name }) => name === tool,
    )!;
    let ownsRun = true;
    const meanwhile = () =>
      options.meanwhile?.(original, view, () => {
        ownsRun = false;
      });
    // The visit questions link asks nothing on a typed request; its original
    // changes while the model answers instead of during the confirmation.
    const asks = tool !== 'remember-visit-questions';
    const generate = jest.fn(async () => {
      if (!asks) await meanwhile();
      return providerSuccess({
        text: 'Untrusted provider prose.',
        finishReason: 'tool_calls' as const,
        toolCalls: [
          {
            id: 'save-call',
            name: tool,
            arguments: { target: parameters.properties.target.enum[0] },
          },
        ],
      });
    });
    const provider = {
      ...apple.provider,
      id: providerId,
      generate,
      capabilities: {
        ...apple.provider.capabilities,
        streaming: false,
        toolCalling: true,
      },
    };
    const { modelId } = apple;
    const model = { providerId, modelId };
    const confirm = jest.fn(async () => {
      await meanwhile();
      return options.approve ?? true;
    });
    const { signal } = new AbortController();
    const base: RagConversationObserver = {
      inputOrigin: 'composer',
      suppressContextualOpening: true,
      retentionSession: session,
      retentionRequestId: request.id,
      retainedHistory: retainedHistoryTurns(
        options.nothingStored ? [] : original.messages,
        '',
      ),
      expectedConversationModel: { ...model, isCurrent: () => true },
      templateProposalOwner: {
        ...model,
        current: () => ownsRun,
        recheck: async () => ownsRun,
        watch: () => () => {},
      },
      confirmHistorySave: confirm,
    };
    const capture = captureGeneratedBookmarks(view.store, 1, undefined);
    const consent = { authorize: async () => 'authorized' as const };
    const outcome = await createRagConversationService({
      selectedAi: async () => ({
        status: 'ready',
        selection: model,
        option: {
          ...apple,
          provider,
          privacyBoundary: 'selected-context-remote',
        },
        provider,
        modelId,
        recipient: 'Synthetic service',
        remoteProcessing: true,
      }),
      consent,
      queryConsent: consent,
      externalEvidence: { search: jest.fn() },
      registry: new LocalEvidenceReferenceRegistry(),
      loadLocalData: async () => ({
        ...localData([]).data,
        openConversationArtifactStorage: async () => storage,
      }),
      createOperationRunId: () => 'synthetic-typed-save',
      ragRunner: runRagConversationTurn,
    })(request.question, [], signal, capture?.bind(base, signal) ?? base);
    capture?.close();
    return {
      outcome,
      confirm,
      generate,
      id: original.id,
      saved: await original.saved(),
    };
  } finally {
    original.close();
  }
}

describe.each(['synthetic-tools', 'chatgpt-plan:synthetic'])(
  'typed saves on %s',
  providerId => {
    test.each(tools)('saves exactly the stored original: %s', async tool => {
      const result = await typedSave(tool, providerId);
      expect(result.outcome).toMatchObject({ status: 'answer' });
      expect(JSON.stringify(result.outcome)).not.toContain('Untrusted');
      expect(result.saved).toEqual([result.id]);
      expect(result.generate).toHaveBeenCalledTimes(1);
    });
  },
);

const failures: Record<
  string,
  NonNullable<NonNullable<Parameters<typeof typedSave>[2]>['meanwhile']>
> = {
  'another session': async (original, view) => {
    view.setLease({ id: 'foreign', version: 0 });
    await original.moveToAnotherSession();
  },
  'an expired lease': async (original, view) => {
    view.setLease({ ...original.session, version: 1 });
    await original.expireSession();
  },
  'another run': (_original, _view, retireRun) => retireRun(),
  'a changed original': original => original.change(),
};

describe.each(Object.keys(failures))('%s', reason => {
  test.each(tools)('refuses the typed save: %s', async tool => {
    const result = await typedSave(tool, 'synthetic-tools', {
      meanwhile: failures[reason],
    });
    expect(result.saved).toEqual([]);
    expect(JSON.stringify(result.outcome)).not.toContain(
      t('savedMemory.generatedReportSaved'),
    );
    expect(result.outcome).not.toHaveProperty('committedAnswerMemory', true);
  });
});

// The visit questions link has its own standing device permission instead.
test.each(tools.filter(tool => tool !== 'remember-visit-questions'))(
  'saves nothing when the typed save is declined: %s',
  async tool => {
    const result = await typedSave(tool, 'synthetic-tools', { approve: false });
    expect(result.confirm).toHaveBeenCalledTimes(1);
    expect(result.saved).toEqual([]);
    expect(result.outcome).not.toHaveProperty('committedAnswerMemory', true);
  },
);

test.each([
  ['remember-conversation-answer', '이 답 저장해 줘'],
  ['remember-daily-report', '이 일일 보고서를 보관해 주세요'],
  ['remember-possibilities-report', '이 질병 가능성 보고서를 저장해 줘'],
  ['remember-health-summary', '그 건강 요약 기억해 줘'],
  ['remember-visit-questions', '진료 질문 저장해 줘'],
] as const)(
  'says there is nothing to save without asking the model: %s',
  async (tool, request) => {
    const result = await typedSave(tool, 'synthetic-tools', {
      request,
      nothingStored: true,
    });
    expect(result.outcome).toMatchObject({
      status: 'answer',
      answer: t('savedMemory.missingGeneratedTarget'),
    });
    expect(result.generate).not.toHaveBeenCalled();
    expect(result.confirm).not.toHaveBeenCalled();
    expect(result.saved).toEqual([]);
  },
);
