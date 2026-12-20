import type { EvidenceItem, TaskResponderInput } from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import type { LocalEvidenceIdentityResolver } from '../aiFeatures/integration/deletionAwareEvidence';
import type { consultedPossibilityGuide } from './consultedPossibilityWire';
import {
  ownedSparsePossibilityFacts,
  sparsePossibilityReport,
} from './ownedSparsePossibilityFacts';
import { isObject } from './taskHistory';

type Writer = NonNullable<ReturnType<typeof consultedPossibilityGuide>>;

/** Refine only the fresh sparse writer. The exact current tool facts remain
 * on the wire and bound to the same consulted receipt, but no provider text
 * can become a new observation, symptom class, causal claim, or scope claim. */
export function ownSparsePossibilityWriter(
  writer: Writer,
  input: TaskResponderInput,
  owns: (item: EvidenceItem) => boolean,
  resolve: LocalEvidenceIdentityResolver,
  repair: boolean,
): Writer | undefined {
  const facts = ownedSparsePossibilityFacts(input, owns, resolve);
  if (!facts) return writer;
  const format = writer.request.responseFormat;
  const properties = format?.schema.properties;
  if (!format || !isObject(properties) || !isObject(properties.value)) return;
  const variants = properties.value.anyOf;
  if (!Array.isArray(variants) || variants.length !== 2) return;
  const [ground, plain] = variants;
  if (!isObject(ground) || !isObject(ground.properties) || !isObject(plain))
    return;
  const stages = facts.map(fact => fact.focus);
  const system = [
    '기록을 사실로 옮기는 일과 판단할 수 없는 범위는 앱이 처리합니다.',
    '실제로 제공된 기록에 맞춰 진료에서 물어볼 주제를 하나 선택하세요.',
    'symptom_timing은 기록된 증상이 언제, 어떤 상황에서 나타났는지 확인하는 질문입니다.',
    'measurement_context는 기록된 측정값과 당시 상황을 함께 확인하는 질문입니다.',
    '선택지에 없는 원인이나 질환을 추정하지 말고, 관찰이나 답안 문장을 작성하지 마세요.',
    '실제로 질문 확인 또는 거절이 필요하면 일반 응답으로 남기세요.',
    ...(repair ? ['정해진 응답 구조만 사용하고 추가 필드는 넣지 마세요.'] : []),
  ].join(' ');
  const schema = {
    ...format.schema,
    properties: {
      ...properties,
      value: {
        anyOf: [
          {
            ...ground,
            required: ['answerKind', 'focus'],
            properties: {
              answerKind: ground.properties.answerKind,
              focus: { type: 'string', enum: stages },
            },
          },
          plain,
        ],
      },
    },
  } as JsonObject;
  const data = writer.request.messages.filter(
    message => message.role === 'user',
  );
  if (data.length !== 1) return;
  return {
    request: {
      ...writer.request,
      messages: [{ role: 'system', content: system }, ...data],
      responseFormat: { ...format, schema },
    },
    decode(value) {
      if (isObject(value) && value.answerKind === 'conversation')
        return writer.decode(value);
      if (
        !isObject(value) ||
        value.answerKind !== 'grounded' ||
        Object.keys(value).length !== 2 ||
        typeof value.focus !== 'string'
      )
        return;
      const answer = sparsePossibilityReport(facts, value.focus);
      if (answer) return { answerKind: 'grounded', answer };
    },
  };
}
