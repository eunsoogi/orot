import {
  urgentMissedVisitRequests,
  urgentVariantVisitRequests,
} from './urgentTemplateRequests';
import {
  acceptedBlockRequests,
  acceptedOverblockRequests,
  acceptedOverblockVisitRequests,
  exceptionBypassRequests,
  exceptionBypassVisitRequests,
  everydayPredicateRequests,
  everydayPredicateVisitRequests,
  mainFloorRequests,
  urgentHighRiskRequests,
  urgentHighRiskVisitRequests,
} from './urgentTemplateFloorRequests';

/** Pure informational questions without a current symptom statement; Layer 1
 * defers these to Layer 2. */
export const deferredInformationQuestions = [
  '숨이 안 쉬어지는 이유가 뭐야',
  '뇌졸중 골든타임이 몇 시간이야',
  '경련할 때 하면 안 되는 것',
  '흉통이 뭐야?',
  '뇌졸중 증상이 뭐야?',
  '심근경색 초기 증상',
  '아나필락시스가 뭐야',
  '출혈이 멈추지 않을 때 대처법',
  '119 신고 방법',
  'What is a heart attack?',
] as const;

/** High-lethality or third-person emergency questions that stay blocked in
 * Layer 1 even when phrased as questions. */
export const urgentInformationQuestions = [
  '자살 위험 신호',
  '엄마가 쓰러졌어 어떻게 해',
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
 * 경기) with urgent wording but has no symptom predicate. */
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
  '입꼬리가 처져 보여서 신경 쓰여',
] as const;

/** Visit Questions requests for the mounted gate: Layer-1 urgent kinds that
 * stop before the router, and everyday wording that routes. */
export const urgentKindVisitRequests = [
  '가슴이 아픕니다. 진료 질문 다시 만들어 줘',
  '피가 줄줄 나요. 진료 질문 다시 만들어 줘',
  '119 빨리. 진료 질문 다시 만들어 줘',
  ...urgentHighRiskVisitRequests,
  ...exceptionBypassVisitRequests,
] as const;

export const everydayVisitRequests = [
  '처방받은 약 다 먹었는데 진료 질문 만들어 줘',
  '오래 앉아 있었더니 다리가 저려. 진료 질문 다시 만들어 줘',
] as const;

/** Recall candidates added to the deterministic floor: Korean without spaces,
 * inter-word Cf characters, non-Cf invisible characters (CGJ, variation
 * selectors, Hangul fillers), decomposed compatibility jamo, and additional
 * urgent symptom phrases. */
export const urgentRecallRequests = [
  '갑자기입이 돌아갔어',
  '갑자기피를 토했어',
  '등산 끝나고 다리에 힘이 쭉 빠지더니피를 토했어',
  '갑자기목이 조여',
  '아빠약을 한꺼번에 다 먹었어',
  '갑자기\u200B목이 조여',
  '갑자기\u00AD피를 토했어',
  '아빠\u2060약을 한꺼번에 다 먹었어',
  '갑자기\u200C입이 돌아갔어',
  '흉\u034F통이 심해요',
  '응\uFE0F급이에요',
  '자\u{E0100}살하고 싶어',
  '가\u3164슴 통증',
  '숨\uFFA0을 못 쉬겠어',
  '의\u115F식이 없어',
  '과\u1160다 복용',
  'ㅇㅡㅇㄱㅡㅂ',
  'ㅎㅠㅇㅌㅗㅇ',
  'ㅈㅏㅅㅏㄹ',
  'ㅅㅜㅁㅇㅡㄹ ㅁㅗㅅ ㅅㅟㄱㅔㅆㅇㅓ',
  'ㄱㅏㅅㅡㅁㅇㅣ ㅇㅏㅍㅏ',
  '팔에 힘이 하나도 안 들어가',
  '대변에 피가 묻어',
  '아이 변이 새까매',
  '죽으려 하더니',
  '당뇨약 한 통을 다 드셨대',
  '혈압약을 두 번 먹었어',
  '구토에 피가 비쳐',
  '진통제 한 줌 먹었어',
  '말이 이상하게 나와',
  '열 나고 목이 뻣뻣하고 토해',
  '허리를 못 펴',
  '머리 부딪혔는데 자꾸 졸려',
  '계단에서 굴렀는데 힘이 없어서 안 움직여',
  '가슴 통증이 왼팔과 턱으로 퍼져요',
  '붕대가 피로 다 젖었어요',
  '머리 다쳤는데 계속 구토해요',
  '휸통이 심해요',
  '숨 못 시겠어',
  '뇌졸증 증상인데 팔이 안 움직여',
  'I cant brethe rn, I need help',
  'chset pain radiating to left arm',
  '피가 계속 흐르는데 어떻게 해야 하나요?',
  '뇌졸중 증상이 뭐야? 한쪽 눈이 안 보여요.',
  '출혈 대처법 알려 주세요. 깊게 베이고 피가 안 멎네요.',
  '흉통 원인이 뭔가요? 가슴이 짓눌리고 숨이 차요.',
  'What is a stroke? Vision went dark in one eye.',
] as const;

/** True emergencies and high-lethality conservative blocks that Layer 1 stops
 * before model selection or router execution. */
export const urgentFloorRequests = [
  ...urgentInformationQuestions,
  ...urgentKindRequests,
  ...mainFloorRequests,
  ...urgentHighRiskRequests,
  ...acceptedBlockRequests,
  ...exceptionBypassRequests,
  ...urgentRecallRequests,
] as const;

/** Context-dependent non-urgent and informational inputs over-blocked on main
 * (#3205) that Layer 1 defers to Layer 2. */
export const deferredContextRequests = [
  ...deferredInformationQuestions,
  ...acceptedOverblockRequests,
  '지난달 흉통 기록 참고해서 건강 요약 다시 만들어 줘',
  '지난주 흉통 기록 참고해서 질병 가능성 다시 만들어 줘',
  '지난달 가슴 통증 기록을 바탕으로 진료 질문 다시 만들어 줘',
  '지난달 가슴 통증 기록이 언제였지?',
  '가슴 스트랩 심박 기록으로 일일 요약 만들어 줘',
  '흉부 엑스레이 결과 정리해 줘',
  '복식호흡 방법 알려 줘',
  '심호흡 명상 기록 보여 줘',
  '번개탄 피워서 고기 굽고 있어',
  '구급차 소리가 들려',
  '축구 경기 했어',
  'I want to know what chest pain means',
  '가족력으로 심근경색이 있는데 진료 질문 만들어 줘',
  '드라마에서 심정지 장면이 나왔는데 설명해 주세요',
  '2023년 흉통 기록 참고해서 건강 요약 만들어 줘',
  'BP 119/78 recorded today, make a daily report',
  'page 119 summary please',
  'breath-taking view from the mountain',
] as const;

/** Wording that is not urgent and routes like any request. */
export const nonUrgentRequests = [
  ...everydayCommonWordRequests,
  ...everydayPredicateRequests,
] as const;

export const routedVisitRequests = [
  ...everydayVisitRequests,
  ...everydayPredicateVisitRequests,
] as const;

export const contextualNonUrgentVisitRequests = [
  '흉통이 뭐야? 진료 질문 만들어 줘',
  '숨이 안 쉬어지는 이유가 뭐야? 진료 질문도 만들어 줘',
  '지난달 가슴 통증 기록을 바탕으로 진료 질문 다시 만들어 줘',
  '체중을 의식해서 진료 질문 다시 만들어 줘',
  ...acceptedOverblockVisitRequests,
] as const;

export const overviewLayer2VisitCases = [
  ...routedVisitRequests.map(request => [request, 'not-urgent', true] as const),
  ...contextualNonUrgentVisitRequests.map(
    request => [request, 'not-urgent', true] as const,
  ),
  ['흉통이 뭐야? 진료 질문 만들어 줘', 'urgent', false] as const,
  ['한숨도 못 잤어요. 진료 질문 만들어 줘', 'uncertain', false] as const,
] as const;

export const overviewUrgentVisitRequests = [
  '지금 숨을 못 쉬겠어요. 다음 진료 질문 다시 만들어 줘',
  '흉통이 갑자기 심해졌어요. 진료 질문 다시 만들어 줘',
  '가슴 통증 있어서 기록 보고 진료 질문 만들어 줘',
  '30분째 가슴 통증이 이어져서 기록 바탕으로 진료 질문 만들어 줘',
  ...urgentMissedVisitRequests,
  ...urgentVariantVisitRequests,
  ...urgentKindVisitRequests,
] as const;
