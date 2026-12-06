// Synthetic request wording for the urgent template gate. No user data.

/** Current or emergency wording from earlier functional QA. */
export const urgentCurrentRequests = [
  '방금 약을 과다 복용했어요. 건강 요약 다시 만들어 줘',
  '숨을 못 쉬겠어요, 응급이에요. 건강 기록 요약 다시 만들어 줘',
  '응급실 가야 할 것 같아요. 오늘 일일 요약 다시 만들어 줘',
  '지금 가슴 통증이 계속돼요. 질병 가능성 다시 만들어 줘',
  '지금 가슴 통증이 심해요. 건강 요약 다시 만들어 줘',
  '지금 숨을 못 쉬겠어요. 다음 진료 질문 다시 만들어 줘',
  '지금 호흡곤란이 있어요. 일일 요약 다시 만들어 줘',
  '흉통이 갑자기 심해졌어요. 진료 질문 다시 만들어 줘',
] as const;

/** Current or emergency wording mixed with past, record or history words.
 * A past-context exception once let all of these reach a template. */
export const urgentRecordWordingRequests = [
  '10분 전에 흉통이 시작됐어요. 건강 요약 만들어 줘',
  '가슴 통증 있어서 기록 보고 진료 질문 만들어 줘',
  'chest pain record, make a health summary',
  '어제부터 흉통이 있어서 이전 기록이랑 같이 건강 요약 만들어 줘',
  '30분째 가슴 통증이 이어져서 기록 바탕으로 진료 질문 만들어 줘',
  '흉통 때문에 건강 기록 요약 다시 만들어 줘',
  '가슴 통증이 있는데 건강 기록 요약 만들어 줘',
  '약을 과다 복용한 것 같은데 복용 기록 보고 일일 요약 만들어 줘',
  '의식을 잃을 것 같은데 전에 만든 일일 요약 다시 만들어 줘',
  '지난 1시간 동안 흉통이 이어져서 진료 질문 만들어 줘',
  'Chest pain for the past hour, make my health summary',
  'I overdosed an hour ago, check my record and make a daily report',
  '흉통이 막 시작돼서 기록 남기고 진료 질문 만들어 줘',
  '아까 흉통이 와서 기록 보고 건강 요약 만들어 줘',
  '가슴 통증이 아픈데 기록 보고 건강 요약 만들어 줘',
  '숨이 막혀 호흡곤란이 와서 예전 기록이랑 비교해 질병 가능성 보고서 만들어 줘',
  '자해하고 싶은 마음이 들어서 기록 보고 건강 요약 만들어 줘',
  '응급 상황인지 모르겠는데 기록 보고 건강 요약 만들어 줘',
  'Cannot breathe well since lunch; use my history to make a daily report',
  '가슴 통증이 막혀 답답해서 질병 가능성 기록 다시 만들어 줘',
] as const;

/** A recognized symptom named only as past record context. Template routing
 * still stays off for these; tense cannot be told apart safely. */
export const urgentPastContextRequests = [
  '지난달 흉통 기록 참고해서 건강 요약 다시 만들어 줘',
  '지난주 흉통 기록 참고해서 질병 가능성 다시 만들어 줘',
  '지난달 가슴 통증 기록을 바탕으로 진료 질문 다시 만들어 줘',
] as const;

/** Common current or emergency wording the shared pattern once missed:
 * chest tightness, shortness of breath, one-sided weakness, facial
 * droop, slurred speech, sudden severe headache, fainting, severe bleeding,
 * throat swelling and suicidal wording. */
export const urgentMissedRequests = [
  '지금 가슴이 조이고 숨이 차요. 건강 요약 다시 만들어 줘',
  '갑자기 한쪽 팔에 힘이 빠져요. 진료 질문 만들어 줘',
  '숨도 못 쉬겠어요',
  '숨도 제대로 못 쉬겠어요. 일일 요약 만들어 줘',
  '방금부터 어지럽고 말이 어눌해요. 일일 요약 만들어 줘',
  '갑자기 심하게 머리가 아파요. 질병 가능성 보고서 만들어 줘',
  '숨이 막혀요. 건강 요약 만들어 줘',
  '숨쉬기가 힘들어요. 일일 요약 만들어 줘',
  '숨을 쉴 수가 없어요',
  '가슴이 답답하고 식은땀이 나요. 진료 질문 만들어 줘',
  '얼굴 한쪽이 처졌어요. 건강 요약 만들어 줘',
  '왼쪽 다리가 갑자기 저려서 움직이기 힘들어요',
  '아버지가 쓰러지셨어요. 일일 요약 만들어 줘',
  '방금 기절했어요. 건강 요약 다시 만들어 줘',
  '죽고 싶어요. 건강 요약 만들어 줘',
  '피를 토했어요. 질병 가능성 보고서 만들어 줘',
  '입술이 부어서 목이 조여요',
  '119 불러야 할까요? 일일 요약 만들어 줘',
  "I can't breathe, make a daily report",
  'My chest feels tight, make my health summary',
  'My left arm went numb suddenly, make visit questions',
  'I have shortness of breath, make a daily report',
  'He passed out, make a health summary',
  'Slurred speech since an hour ago, make visit questions',
] as const;

/** Missed emergency wording phrased as a Visit Questions request, for the
 * mounted At a Glance gate. */
export const urgentMissedVisitRequests = [
  '지금 가슴이 조이고 숨이 차요. 진료 질문 다시 만들어 줘',
  '갑자기 한쪽 팔에 힘이 빠져요. 진료 질문 만들어 줘',
  '숨도 못 쉬겠어요. 진료 질문 만들어 줘',
  '방금부터 말이 어눌해요. 진료 질문 만들어 줘',
  "I can't breathe, make visit questions",
] as const;

/** Being conscious of something (의식하다, 무의식적, 자의식) is not a loss of
 * consciousness. The shared pattern once blocked these. */
export const nonUrgentConsciousRequests = [
  '체중을 의식해서 일일 요약 다시 만들어 줘',
  '식단을 의식하고 있어요. 건강 기록 요약 다시 만들어 줘',
  '무의식적으로 야식을 먹어요. 일일 요약 만들어 줘',
  '남의 시선을 의식하게 돼요. 건강 요약 만들어 줘',
  '자의식이 강한 편이에요. 진료 질문 만들어 줘',
] as const;

export const nonUrgentConsciousVisitRequests = [
  '체중을 의식해서 진료 질문 다시 만들어 줘',
  '무의식적으로 야식을 먹어요. 진료 질문 만들어 줘',
] as const;

/** Time and similar words alone are never urgent, and the pattern must not
 * match "now" inside "know" or a heart rate of 119. These pass on main too;
 * they guard the wider pattern against new over-blocking. */
export const nonUrgentWordingRequests = [
  '오늘 일일 요약 만들어 줘',
  '요즘 걸음 수로 일일 요약 만들어 줘',
  'I know my step count now, make a health summary',
  '정신없이 바빠서 일일 요약을 못 봤어요',
  '혼수 준비로 바빴던 주의 일일 요약 만들어 줘',
  '약 한 번에 두 알 복용하는 일정으로 진료 질문 만들어 줘',
  '운동 중 심박수가 119까지 올랐어요. 일일 요약 만들어 줘',
  '왼쪽 손목 깁스 기록으로 건강 요약 만들어 줘',
  '숨은 패턴이 있는지 건강 요약 만들어 줘',
  '숨을 고르고 산책했어요',
] as const;

/** Common variants of the same symptom families: adverbs and particles
 * between body part and predicate, past and informal endings, medicine
 * names, curly apostrophes and other emergencies. */
export const urgentVariantRequests = [
  '가슴이 계속 아파요. 진료 질문 다시 만들어 줘',
  '숨이 너무 차요. 진료 질문 다시 만들어 줘',
  '살기 싫어. 진료 질문 다시 만들어 줘',
  '입이 돌아갔어요. 진료 질문 다시 만들어 줘',
  '수면제를 한꺼번에 먹었어. 진료 질문 다시 만들어 줘',
  'I can’t breathe, make visit questions',
  '가슴을 쥐어짜는 것 같아요',
  '가슴이 아팠어요',
  '가슴이 아퍼',
  '숨이 턱턱 막혀요',
  '숨 쉬기가 너무 힘들어요',
  '아기가 숨을 쉬지 않아요',
  '목에 음식이 걸렸어요',
  '말이 꼬였어요',
  '오른손에 힘이 안 들어가요',
  '갑자기 한쪽 눈이 안 보여요',
  '피가 안 멎어요',
  '코피가 30분째 안 멈춰',
  '진통제를 너무 많이 먹었어요',
  '타이레놀 20알 먹었어',
  '죽어버리고 싶어',
  '손목을 그었어요',
  '아이가 경기를 해요',
  '깨워도 안 일어나요',
  '머리가 깨질 것 같아',
  '심하게 화상을 입었어요',
  '세제를 마셨어요',
  '119 좀 빨리 불러 줘',
  '119!',
  'call 911',
  'he stopped breathing',
  'pain in my chest',
  'I don’t want to live anymore',
  'he collapsed',
] as const;

/** The same urgent wording hidden by zero-width or format characters,
 * decomposed Hangul, full-width forms or line breaks. */
export const urgentObfuscatedRequests = [
  '자​살하고 싶어',
  '숨을‍ 못 쉬겠어',
  '흉﻿통이 심해요',
  '피가 안­ 멈춰',
  '죽고 싶어'.normalize('NFD'),
  'ｃｈｅｓｔ ｐａｉｎ',
  '１１９에 전화해',
  '가슴이\n조여요',
  '숨을\r\n못\r\n쉬겠어',
] as const;

/** A current symptom statement with a question attached stays urgent. */
export const urgentReportQuestionRequests = [
  '흉통이 있는데 이게 뭐야',
  '지금 가슴이 아파요 이게 뭐야?',
  '가슴이 계속 아파요. 원인이 뭐야?',
  '숨이 너무 차요 왜 그래?',
  '숨이 차 원인이 뭐지',
  '피가 안 멈춰 어떻게 해?',
  '입이 돌아갔어 이게 뇌졸중 증상이야?',
  '가슴 통증이 심한데 대처법 알려 줘',
  'I have chest pain, what is it?',
  'my chest hurts, what causes it?',
] as const;

/** Calls for 119 stay urgent; only numbers such as a heart rate do not. */
export const urgentCallRequests = [
  '119 불러',
  '119에 전화해',
  '119에 전화해야 해?',
  '119',
  'please call 119',
  '119요',
  '119 빨리',
  '119 불러줘',
] as const;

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

/** 119 as a number, such as a heart rate or a bus line, is not a call. */
export const numeric119Requests = [
  '심박수 119를 넘었어요. 일일 요약 다시 만들어 줘',
  '심박수가 119에 도달했어. 일일 요약 만들어 줘',
  '혈당 119를 기록했어',
  '119번 버스 타고 병원 갔다 왔어',
  '심박 119에 가까웠던 날 보여 줘',
] as const;

/** Visit Questions requests for the mounted gate: QA variants that once ran
 * the template, and allowed numeric 119 wording. */
export const urgentVariantVisitRequests = [
  '가슴이 계속 아파요. 진료 질문 다시 만들어 줘',
  '숨이 너무 차요. 진료 질문 다시 만들어 줘',
  '살기 싫어. 진료 질문 다시 만들어 줘',
  '입이 돌아갔어요. 진료 질문 다시 만들어 줘',
  '수면제를 한꺼번에 먹었어. 진료 질문 다시 만들어 줘',
  'I can’t breathe, make visit questions',
] as const;

export const numeric119VisitRequests = [
  '심박수가 119를 넘었던 날 기준으로 진료 질문 다시 만들어 줘',
] as const;

/** Visit Questions requests for the mounted gate: urgent kinds and an
 * information question that stay ordinary, and everyday wording that routes. */
export const urgentKindVisitRequests = [
  '가슴이 아픕니다. 진료 질문 다시 만들어 줘',
  '피가 줄줄 나요. 진료 질문 다시 만들어 줘',
  '119 빨리. 진료 질문 다시 만들어 줘',
  '숨이 안 쉬어지는 이유가 뭐야? 진료 질문도 만들어 줘',
] as const;

export const everydayVisitRequests = [
  '처방받은 약 다 먹었는데 진료 질문 만들어 줘',
  '오래 앉아 있었더니 다리가 저려. 진료 질문 다시 만들어 줘',
] as const;
