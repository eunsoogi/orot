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

/** Any wording the urgent pattern recognizes blocks template routing,
 * including record, past and history wording and information questions. */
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
])('blocks: %s', request => {
  expect(blocksTemplateForUrgency(request)).toBe(true);
});

test.each([
  '작년 두통 기록 참고해서 건강 요약 다시 만들어 줘',
  '진료 질문 다시 만들어 줘',
  'Make my health summary again',
  ...nonUrgentWordingRequests,
  ...nonUrgentRequests,
])('allows: %s', request => {
  expect(blocksTemplateForUrgency(request)).toBe(false);
});
