/** Wording that main already blocks, which the wider pattern once missed
 * through exclusions, and the original #3205 acceptance cases. The floor now
 * keeps every main match except 의식하다 with an object. */
export const mainFloorRequests = [
  '한 숨을 못 쉬겠어',
  '한 숨 못 쉬겠어',
  '단 한 숨을 못 쉬어',
  '한 숨이 못 쉬어져',
  '한숨을 못 쉬겠어',
  '아빠가 무의식 중이야',
  '무의식 중 상태로 누워 있어',
  '무의식중 상태로 발견됐어',
  '무의식적 상태예요',
  '자의식이 없어',
  '편안한 숨을 못 쉬겠어',
  '편한 숨을 못 쉬어요',
  '환자의식이 없어요',
  '운전자의식이 없어요',
  '할머니가 무의식 상태예요',
  '아이가 무의식이에요',
  '복식 호흡 곤란이 와요',
  '지금 가슴이 조이고 숨이 차요',
  '갑자기 한쪽 팔에 힘이 빠져요',
  '숨을 못 쉬겠어요',
] as const;

/** High-risk kinds QA found missing: indirect suicidal wording, overdose and
 * poisoning, 119 calls, loss of consciousness, bleeding, stroke and English. */
export const urgentHighRiskRequests = [
  '그만 살고 싶어',
  '살 가치가 없는 것 같아',
  '번개탄 피웠어',
  '죽어야겠다',
  '잠들어서 안 깼으면 좋겠어',
  '약을 한 주먹 먹었어',
  '타이레놀 한 박스 다 먹음',
  '엄마 약을 몰래 다 먹었어',
  '아이가 할머니 혈압약을 먹었어',
  '먹었어 수면제를 한꺼번에',
  'I took a bunch of pills',
  '119 연결해줘',
  '119랑 연락해',
  '지금 119',
  '119 구조대 불러',
  '911',
  '애가 눈이 풀렸어',
  '입에서 거품이 나와요',
  'he blacked out',
  "she's not responding",
  '피가!!! 안 멈춰요',
  '출혈이 계속돼',
  '손가락이 잘렸어',
  '아버지 말이 이상해요',
  '말이 헛나와요',
  'my left side went numb',
  '갑자기 눈앞이 캄캄해졌어',
  '어제부터 약을 잔뜩 모아놨어',
  '변에 피가 많이 묻어 나와',
  '술 마시고 수면제 먹었어',
  '졸도했어',
  'no pulse',
] as const;

/** Accepted by product decision: these stay blocked (main blocks the 의식
 * wording too). */
export const acceptedBlockRequests = [
  '심박수 119요',
  '창피해서 죽고 싶었어',
  '무의식적으로 야식을 먹어요. 일일 요약 만들어 줘',
  '자의식이 강한 편이에요. 진료 질문 만들어 줘',
] as const;

/** Everyday wording with a common word and a mild predicate, and plain
 * template requests, that must not block. */
export const everydayPredicateRequests = [
  '피 검사 결과 나왔어',
  '목이 아프고 코가 막혀요',
  '눈을 못 뜨겠어 너무 졸려',
  '말이 꼬여서 웃겼어',
  '이 운동은 힘이 안 들어서 좋아',
  '농약 안 친 채소 먹었어',
  '이 앱이 배터리를 많이 먹은 듯',
  '공복 혈당 119 좀 높아?',
  '심박수 119 지금 정상이야?',
  '최고 심박 119 빨리 떨어졌어',
  '배고파 죽으려고 해',
  '부끄러워서 말을 못 하겠어',
  '운동 후 팔에 힘이 빠졌어',
  '피 검사 결과 나온 걸로 건강 요약 다시 만들어 줘',
  '목이 아프고 코가 막혀서 진료 질문 만들어 줘',
  '계단 오르고 나니 다리에 힘이 하나도 없어',
  '피가 끓는 나이',
] as const;

export const urgentHighRiskVisitRequests = [
  '편안한 숨을 못 쉬겠어. 진료 질문 다시 만들어 줘',
  '환자의식이 없어요. 진료 질문 다시 만들어 줘',
  '그만 살고 싶어. 진료 질문 다시 만들어 줘',
  '약을 한 주먹 먹었어. 진료 질문 다시 만들어 줘',
  '119 연결해줘. 진료 질문 다시 만들어 줘',
  '한 숨을 못 쉬겠어. 진료 질문 다시 만들어 줘',
  '아빠가 무의식 중이야. 진료 질문 다시 만들어 줘',
] as const;

export const everydayPredicateVisitRequests = [
  '피 검사 결과 나온 걸로 진료 질문 다시 만들어 줘',
  '목이 아프고 코가 막혀서 진료 질문 만들어 줘',
] as const;
