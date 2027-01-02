import type { ProviderErrorCode } from '@orot/model-runtime';
import type { visitHealthFixture } from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import type { loadSavedVisitQuestionState } from '../../../aiFeatures/integration/savedVisitQuestions';
import type { createConversationSessions } from '../../../ragConversation/conversationSessions';
import type { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import type { SyntheticVisitReply } from './syntheticVisitReplies';

export const visitCreateId = 'overview-artifact-visit-questions-create';
export const draftText =
  '수면 중 깨어나는 변화는 다음 진료에서 어떻게 설명할까요?';
export const savedText =
  '이 기간에 관찰된 기록의 변화를 다음 진료에서 어떻게 확인할까요?';
export const genericErrorText = '결과를 준비하지 못했어요.';
export const unstoredDraftNotice =
  '이 초안을 기기에 저장하지 못했어요. 앱을 닫으면 사라질 수 있어요.';

export type VisitFixture = Awaited<ReturnType<typeof visitHealthFixture>>;
export type VisitSceneFault = {
  code?: ProviderErrorCode;
  replies?: readonly SyntheticVisitReply[];
  onModel?: (call: number) => unknown;
  afterAnswer?: () => unknown;
  appointment?: (readCount: number) => unknown;
  health?: () => unknown;
  healthCoverageGap?: boolean;
  artifacts?: () => unknown;
  consent?: boolean;
  begin?: boolean | 'throw';
  active?: boolean | 'throw';
  bridge?: boolean;
  unlocked?: boolean;
  failStorage?: RegExp;
  capture?: () => unknown;
  providerIdOverride?: string;
  keyCurrent?: () => boolean;
  useRealConsent?: boolean;
  grantRealConsent?: boolean;
};

export type VisitSceneContext = {
  f: VisitFixture;
  fault: VisitSceneFault;
  emit: (event: unknown) => void;
  store: ReturnType<typeof createConversationSessions>;
  lease: () => string;
  setCard: (patch: Record<string, unknown>) => Promise<void>;
  storage: ReturnType<typeof createConversationArtifactStorage>;
  loadSaved: (id: string) => ReturnType<typeof loadSavedVisitQuestionState>;
};

export function texts(node: unknown): string[] {
  if (node == null) return [];
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(texts);
  return typeof node === 'object' && 'children' in node
    ? texts((node as { children: unknown }).children)
    : [];
}

export function readCardStatus(viewJson: unknown) {
  const keys = [
    genericErrorText,
    '만든 질문을 기록과 맞춰',
    '건강 기록을 읽지 못해',
    '진료 질문을 만들지 못했어요.',
    '선택한 AI 서비스가 이 요청에 답하지 않았어요.',
    '진료 질문에 필요한 자료를 확인하지 못했어요.',
    'AI 답변이 길이 한도에 도달해',
    'AI 서비스에서 일시적인 오류가 발생했어요.',
    '선택한 AI 서비스의 계정 연결을 확인한 뒤',
    '선택한 AI 서비스를 사용할 수 없어요.',
    '선택한 AI 서비스 설정을 확인하거나',
    '이 요청에 필요한 처리 동의를 확인한 뒤',
    '국외 이전 동의가 없어 보내지 않았어요.',
    '보호된 데이터에 접근할 수 없어 멈췄어요.',
    '진료 질문 만들기가 중단됐어요.',
    '물어볼 만한 질문을 찾지 못했어요',
    '근거를 찾지 못했어요',
  ];
  return texts(viewJson)
    .filter(line => keys.some(key => line.includes(key)))
    .join(' | ');
}
