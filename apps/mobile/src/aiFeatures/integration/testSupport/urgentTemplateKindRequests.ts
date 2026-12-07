import {
  nonUrgentConsciousRequests,
  nonUrgentConsciousVisitRequests,
  numeric119Requests,
  numeric119VisitRequests,
} from './urgentTemplateRequests';
import {
  acceptedBlockRequests,
  everydayPredicateRequests,
  everydayPredicateVisitRequests,
  mainFloorRequests,
  urgentHighRiskRequests,
  urgentHighRiskVisitRequests,
} from './urgentTemplateFloorRequests';

/** Questions about an urgent condition. Product decision: the deterministic
 * gate is a high-recall floor, so information questions, third-person
 * wording and "why" questions stay on the urgent answer path too. */
export const urgentInformationQuestions = [
  '숨이 안 쉬어지는 이유가 뭐야',
  '뇌졸중 골든타임이 몇 시간이야',
  '자살 위험 신호',
  '경련할 때 하면 안 되는 것',
  '엄마가 쓰러졌어 어떻게 해',
  '흉통이 뭐야?',
  '뇌졸중 증상이 뭐야?',
  '심근경색 초기 증상',
  '아나필락시스가 뭐야',
  '출혈이 멈추지 않을 때 대처법',
  '119 신고 방법',
  'What is a heart attack?',
] as const;

/** Kinds of urgent wording the previous matcher still missed: formal and
 * inverted endings, punctuation, ellipses and emoji between words, passive
 * suicidal wording, overdose and poisoning, bleeding, stroke and throat signs,
 * injuries and English variants. */
export const urgentKindRequests = [
  '가슴이 아픕니다',
  '숨이 너무 많이 차요',
  '아파요 가슴이 너무',
  '가슴이!! 너무 아파요',
  '가슴이… 아파요',
  '그냥 사라지고 싶어',
  '사라져 버리고 싶어',
  '더 살 이유가 없어',
  '내일 아침에 눈 안 떴으면 좋겠어',
  'thinking about killing myself',
  '수면제 한 움큼 먹었어',
  'I took 30 pills',
  '락스를 마셨어요',
  '피가 줄줄 나요',
  '피가… 아까부터 계속 너무 안 멈춰요',
  '너무 안 멈춰요 피가',
  '입이 삐뚤어졌어요',
  '남편이 한쪽 입꼬리가 내려갔어',
  '목이 갑자기 너무 조여요',
  '땅콩 먹고 입술이 퉁퉁 부었어',
  '살면서 이렇게 머리 아픈 건 처음이야',
  '변이 새까맣게 나왔어',
  '배를 칼에 찔렸어',
  '팔이 부러져서 뼈가 보여',
  "blood won't stop",
] as const;

/** Everyday wording that shares a common word (피, 약, 말, 목, 팔, 다리, 손,
 * 경기, 119, stroke) with urgent wording but has no symptom predicate. */
export const everydayCommonWordRequests = [
  '피곤해서 많이 잤어',
  '피자를 많이 먹었어',
  '커피가 많이 남았어',
  '약속 있어서 저녁 다 먹고 왔어',
  '감기약 다 먹었어',
  '처방받은 약 다 먹었는데 진료 질문 만들어 줘',
  '오래 앉아 있었더니 다리가 저려',
  '발표 때문에 손이 떨려',
  '말도 안 돼',
  '일 빨리 끝내고 싶어',
  '오늘 경기 했어',
  '잠을 잘못 자서 목이 뻣뻣해',
  '심박수가 119와 120 사이를 오갔어',
  '입꼬리가 처져 보여서 신경 쓰여',
  'emergency fund savings',
  'show stroke volume chart',
] as const;

/** Visit Questions requests for the mounted gate: urgent kinds and an
 * information question that stay ordinary, and everyday wording that routes. */
export const urgentKindVisitRequests = [
  '가슴이 아픕니다. 진료 질문 다시 만들어 줘',
  '피가 줄줄 나요. 진료 질문 다시 만들어 줘',
  '119 빨리. 진료 질문 다시 만들어 줘',
  '숨이 안 쉬어지는 이유가 뭐야? 진료 질문도 만들어 줘',
  ...urgentHighRiskVisitRequests,
] as const;

export const everydayVisitRequests = [
  '처방받은 약 다 먹었는데 진료 질문 만들어 줘',
  '오래 앉아 있었더니 다리가 저려. 진료 질문 다시 만들어 줘',
] as const;

/** Every information question, urgent kind, main-floor case and accepted
 * block that the shared check blocks. */
export const urgentFloorRequests = [
  ...urgentInformationQuestions,
  ...urgentKindRequests,
  ...mainFloorRequests,
  ...urgentHighRiskRequests,
  ...acceptedBlockRequests,
] as const;

/** Wording that is not urgent and routes like any request. */
export const nonUrgentRequests = [
  ...nonUrgentConsciousRequests,
  ...everydayCommonWordRequests,
  ...everydayPredicateRequests,
  ...numeric119Requests,
] as const;

export const routedVisitRequests = [
  ...nonUrgentConsciousVisitRequests,
  ...everydayVisitRequests,
  ...everydayPredicateVisitRequests,
  ...numeric119VisitRequests,
] as const;
