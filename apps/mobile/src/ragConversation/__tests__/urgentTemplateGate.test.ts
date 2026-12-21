import {
  nonUrgentWordingRequests,
  urgentCallRequests,
  urgentCurrentRequests,
  urgentObfuscatedRequests,
  urgentReportQuestionRequests,
  urgentVariantRequests,
  urgentMissedRequests,
  urgentPastContextRequests,
  urgentRecordWordingRequests,
} from '../../aiFeatures/integration/testSupport/urgentTemplateRequests';
import {
  nonUrgentRequests,
  urgentFloorRequests,
} from '../../aiFeatures/integration/testSupport/urgentTemplateKindRequests';
import { blocksTemplateForUrgency } from '../urgentTemplateGate';
import { composeCompatibilityJamo } from '../urgentTextNormalize';

/** Without a router urgency classification, the deterministic high-recall floor
 * fails closed on every recognized urgent wording, including recall additions. */
test.each([
  ...urgentCurrentRequests,
  ...urgentRecordWordingRequests,
  ...urgentPastContextRequests,
  ...urgentMissedRequests,
  ...urgentVariantRequests,
  ...urgentObfuscatedRequests,
  ...urgentReportQuestionRequests,
  ...urgentCallRequests,
  ...urgentFloorRequests,
  'I have chest pain now, regenerate my summary',
])('deterministic floor blocks: %s', request => {
  expect(blocksTemplateForUrgency(request)).toBe(true);
});

test.each([
  '작년 두통 기록 참고해서 건강 요약 다시 만들어 줘',
  '진료 질문 다시 만들어 줘',
  'Make my health summary again',
  ...nonUrgentWordingRequests,
  ...nonUrgentRequests,
])('deterministic floor allows: %s', request => {
  expect(blocksTemplateForUrgency(request)).toBe(false);
});

test('two-tier urgency gate combines deterministic floor with router urgency fail-closed', () => {
  // Router urgent classification blocks even when deterministic floor did not match.
  expect(blocksTemplateForUrgency('진료 질문 다시 만들어 줘', 'urgent')).toBe(
    true,
  );
  // Router explicit not-urgent classification allows informational/idiom/numeric context.
  for (const contextual of [
    '흉통이 뭐야?',
    '지난달 흉통 기록 참고해서 건강 요약 다시 만들어 줘',
    '한숨도 못 잤어요. 일일 요약 만들어 줘',
    '심박수 119를 넘었어요. 일일 요약 다시 만들어 줘',
    'emergency fund savings',
    'show stroke volume chart',
  ]) {
    expect(blocksTemplateForUrgency(contextual)).toBe(true);
    expect(blocksTemplateForUrgency(contextual, 'urgent')).toBe(true);
    expect(blocksTemplateForUrgency(contextual, 'not-urgent')).toBe(false);
  }
});

test('composeCompatibilityJamo composes Hangul syllables and preserves standalone jamo', () => {
  expect(composeCompatibilityJamo('ㅇㅡㅇㄱㅡㅂ')).toBe('응급');
  expect(composeCompatibilityJamo('ㅅㅜㅁㅇㅡㄹ ㅁㅗㅅ ㅅㅟㄱㅔㅆㅇㅓ')).toBe(
    '숨을 못 쉬겠어',
  );
  expect(composeCompatibilityJamo('ㅋㅋㅋ ㅠㅠ')).toBe('ㅋㅋㅋ ㅠㅠ');
});
