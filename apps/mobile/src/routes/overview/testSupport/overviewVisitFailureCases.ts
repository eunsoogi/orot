import { t } from '../../../i18n';
import type {
  VisitSceneContext,
  VisitSceneFault,
} from './overviewVisitTakeoverTypes';
import { goal, questions, read } from './visitReplyScripts';

export const VISIT_FAILURE_COPY = {
  unknown: '진료 질문을 만들지 못했어요. 잠시 후 다시 시도해 주세요.',
  refused:
    '선택한 AI 서비스가 이 요청에 답하지 않았어요. 다시 시도하거나 AI 모델을 바꿔 보세요.',
  requiredToolMissing:
    '진료 질문에 필요한 자료를 확인하지 못했어요. 다시 시도해 주세요.',
  outputLength:
    'AI 답변이 길이 한도에 도달해 진료 질문을 완성하지 못했어요. 다시 시도해 주세요.',
  answerUnverified:
    '만든 질문을 기록과 맞춰 확인하지 못해 표시하지 않았어요. 다시 시도해 주세요.',
  recordsUnread:
    '건강 기록을 읽지 못해 진료 질문을 만들지 못했어요. 잠시 후 다시 시도해 주세요.',
  protectedData:
    '보호된 데이터에 접근할 수 없어 멈췄어요. 기기 잠금을 해제한 뒤 다시 시도해 주세요.',
  interruptedOther:
    '진료 질문 만들기가 중단됐어요. 앱을 연 상태에서 다시 시도해 주세요.',
} as const;

export type VisitFailureCase = readonly [
  string,
  (ctx: VisitSceneContext) => VisitSceneFault,
  string,
];

export const visitFailureCases: readonly VisitFailureCase[] = [
  [
    'provider refusal',
    () => ({ code: 'safety_refusal' }),
    VISIT_FAILURE_COPY.refused,
  ],
  [
    'required tool missing',
    () => ({ code: 'required_tool_missing' }),
    VISIT_FAILURE_COPY.requiredToolMissing,
  ],
  [
    'output length limit',
    () => ({ code: 'output_length_limit' }),
    VISIT_FAILURE_COPY.outputLength,
  ],
  [
    'malformed reply',
    () => ({ code: 'malformed_response' }),
    VISIT_FAILURE_COPY.answerUnverified,
  ],
  [
    'unverified citation',
    () => ({ replies: [read, questions('evidence-99')] }),
    VISIT_FAILURE_COPY.answerUnverified,
  ],
  [
    'health read failure',
    () => ({
      health: () => {
        throw new Error('synthetic read failure');
      },
      replies: [read, goal],
    }),
    VISIT_FAILURE_COPY.recordsUnread,
  ],
  [
    'provider internal throw',
    () => ({
      onModel: () => {
        throw new Error('synthetic provider failure');
      },
    }),
    t('ragConversation.failureProviderInternal'),
  ],
  [
    'provider config error',
    () => ({ code: 'duplicate_provider' }),
    t('ragConversation.failureProviderConfiguration'),
  ],
  [
    'protected data locked',
    () => ({ unlocked: false }),
    VISIT_FAILURE_COPY.protectedData,
  ],
  [
    'lease denied',
    () => ({ begin: false }),
    VISIT_FAILURE_COPY.interruptedOther,
  ],
  [
    'bridge unavailable',
    () => ({ begin: false, bridge: false }),
    VISIT_FAILURE_COPY.interruptedOther,
  ],
  [
    'lease check failed',
    () => ({ begin: 'throw' }),
    VISIT_FAILURE_COPY.interruptedOther,
  ],
  [
    'background expired',
    ctx => ({
      onModel: () => ctx.emit({ kind: 'expired', requestId: ctx.lease() }),
    }),
    VISIT_FAILURE_COPY.interruptedOther,
  ],
];
