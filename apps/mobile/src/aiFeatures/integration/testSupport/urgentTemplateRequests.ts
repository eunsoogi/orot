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
