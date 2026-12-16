import type { TaskResponderContract } from '@orot/agent-runtime';
import type { GroundedRagAnswer } from '../task';

export function a2uiAnswerContract() {
  return {
    createResultSchema: () => ({
      properties: { answer: {} },
      required: ['answer'],
    }),
    validateResult: (raw: Record<string, unknown>) => ({
      status: 'valid',
      value: { answerKind: 'conversation', ...raw },
    }),
  } as unknown as TaskResponderContract<GroundedRagAnswer>;
}
