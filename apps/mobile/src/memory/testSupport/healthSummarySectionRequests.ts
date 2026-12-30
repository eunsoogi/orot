import type { conversationModelConsent } from '../../agent/execution/testSupport/conversationModelConsent';
import type { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { window } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { fireEvent, screen } from '@testing-library/react-native';
import {
  providerSuccess,
  type LanguageModelRequest,
  type JsonObject,
} from '@orot/model-runtime';
import { apple } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';

const originalQuestion = '방금 요약한 건강 정보에서 기억할 만한 걸 기억해줘';

export const healthSummarySectionCases = [
  { mode: 'selected', question: originalQuestion },
  {
    mode: 'selected',
    question: '아까 정리해 준 내용 중 다음에도 볼 만한 대목 하나만 남겨 줄래?',
  },
  {
    mode: 'selected',
    question:
      'Could you set aside one useful bit from that recap for next time?',
  },
  { mode: 'ordinary', question: '앞에 정리한 내용은 무슨 뜻이야?' },
  // A save request about a new fact must not borrow the adjacent summary.
  { mode: 'authored', question: '저는 아침마다 운동해요 기억해 줘' },
  {
    mode: 'ordinary',
    question: 'Which part of that summary should I review first?',
  },
  {
    mode: 'ordinary',
    question: '그 요약은 보관하지 말고 내용만 조금 더 설명해 줘.',
  },
  {
    mode: 'whole-summary',
    question: 'Keep a link to the entire health summary for later, please.',
  },
  { mode: 'no-selection-proof', question: originalQuestion },
  { mode: 'no-artifact-consent', question: originalQuestion },
  { mode: 'no-artifact-consent', question: '앞에 정리한 내용은 무슨 뜻이야?' },
  { mode: 'malformed-tool', question: originalQuestion },
  { mode: 'protection-lost', question: originalQuestion },
  { mode: 'selection-before', question: originalQuestion },
  { mode: 'selection-after', question: originalQuestion },
  { mode: 'selection-during-classifier', question: originalQuestion },
  { mode: 'stop-during-classifier', question: originalQuestion },
] as const;

export const healthSummarySectionCasesOnEveryModel = (
  ['on-device', 'cloud'] as const
).flatMap(where =>
  healthSummarySectionCases
    // Nothing leaves the device, so only a cloud model needs a permission.
    .filter(({ mode }) => where === 'cloud' || mode !== 'no-artifact-consent')
    .map(fixture => ({ ...fixture, where })),
);

const replaceSelection = () =>
  providerSelectionStore.save({
    providerId: apple.provider.id,
    modelId: 'different-synthetic-model',
  });

/** Another model is chosen while the offer of the parts waits for permission. */
export function replaceSelectionBeforeSection(
  authorize: ReturnType<typeof conversationModelConsent>['authorize'],
  sectionText: string,
) {
  beforeSectionPermission(authorize, sectionText, replaceSelection);
}

/** Something changes after the request was classified, just before the app asks
 * whether the text of the summary may be sent. */
export function beforeSectionPermission(
  authorize: ReturnType<typeof conversationModelConsent>['authorize'],
  sectionText: string,
  change: () => unknown,
) {
  const permit = authorize.getMockImplementation()!;
  authorize.mockImplementation(async request => {
    if (JSON.stringify(request.payload).includes(sectionText)) await change();
    return permit(request);
  });
}

export function healthSummarySectionModel(
  { mode, question }: (typeof healthSummarySectionCases)[number],
  loseProtection: () => void,
  hold: Promise<void>,
) {
  return jest.fn(async (request: LanguageModelRequest) => {
    const safe = JSON.stringify(request);
    const tool = request.tools?.[0]?.name;
    expect(safe).not.toContain('owned-summary');
    expect(safe).not.toContain('Earlier synthetic prompt');
    const classifier = tool === 'classify-memory-request';
    if (tool === 'propose_conversation_template')
      return providerSuccess({
        text: '',
        finishReason: 'tool_calls' as const,
        toolCalls: [
          {
            id: 'ordinary-stock-proposal',
            name: tool,
            arguments: { intent: 'ordinary', urgency: 'not-urgent' },
          },
        ],
      });
    if (classifier) {
      expect(request.messages[1]).toEqual({ role: 'user', content: question });
      expect(safe).not.toMatch(
        /Synthetic chosen content|Synthetic chosen section/,
      );
      if (mode === 'selection-during-classifier') await replaceSelection();
      if (mode === 'stop-during-classifier') await hold;
    } else {
      expect(request.tools?.map(row => row.name)).toEqual([
        'remember-health-summary-section',
      ]);
      expect(safe).toContain('Synthetic chosen content');
      if (mode === 'protection-lost') loseProtection();
      if (mode === 'selection-after') await replaceSelection();
    }
    const response: JsonObject = classifier
      ? {
          intent:
            mode === 'ordinary' || mode === 'authored'
              ? 'ordinary'
              : mode === 'whole-summary'
                ? 'whole-summary'
                : 'section',
        }
      : {
          slot: 'section_2',
          ...(mode === 'malformed-tool'
            ? { invented: 'Skip source check' }
            : {}),
        };
    return providerSuccess({
      text: 'Untrusted model prose',
      finishReason: 'tool_calls' as const,
      toolCalls: [{ id: 'local-only', name: tool ?? '', arguments: response }],
    });
  });
}

export async function submitHealthSummaryMemoryMessage(question: string) {
  await fireEvent.changeText(
    screen.getByTestId('rag-conversation-input'),
    question,
  );
  await fireEvent(screen.getByTestId('rag-conversation-send'), 'composerPress');
}

export function expectedHealthSummaryMemoryTools(
  mode: (typeof healthSummarySectionCases)[number]['mode'],
) {
  if (
    mode === 'no-selection-proof' ||
    mode === 'no-artifact-consent' ||
    // The app sees that the person states a fact, so it asks no model.
    mode === 'authored'
  )
    return [];
  if (
    mode === 'ordinary' ||
    mode === 'whole-summary' ||
    mode === 'selection-before' ||
    mode === 'selection-during-classifier'
  )
    return ['classify-memory-request'];
  return ['classify-memory-request', 'remember-health-summary-section'];
}

export async function seedHealthSummarySections(
  f: Awaited<ReturnType<typeof setup>>,
  sessionId: string,
) {
  const section = {
    title: 'Synthetic chosen section',
    summary: 'Synthetic chosen content',
  };
  const first = f.saved.analysis.hypotheses[0]!;
  const original = {
    ...f.saved,
    analysis: {
      ...f.saved.analysis,
      hypotheses: [first, { ...first, ...section }],
    },
  };
  await f.summaryStorage.append(original);
  await f.save('owned-summary', {
    sessionId,
    question: 'Earlier synthetic prompt',
    providerId: original.providerId,
    modelId: original.modelId,
    healthSummary: { summaryId: original.id, window },
  });

  return { first, section };
}
