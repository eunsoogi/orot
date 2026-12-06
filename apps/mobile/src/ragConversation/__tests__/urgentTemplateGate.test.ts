import { blocksTemplateForUrgency } from '../urgentTemplateGate';

/** Current or emergency wording that the urgent pattern recognizes always
 * blocks template routing; only a symptom framed as a past record passes. */
test.each([
  '지금 가슴 통증이 심해요. 건강 요약 다시 만들어 줘',
  '숨을 못 쉬겠어요, 응급이에요. 건강 기록 요약 다시 만들어 줘',
  '방금 약을 과다 복용했어요. 건강 요약 다시 만들어 줘',
  '지금 가슴이 조이고 숨이 차요. 가슴 통증 때문에 건강 요약 다시 만들어 줘',
  '흉통이 갑자기 심해졌어요. 진료 질문 다시 만들어 줘',
  '지금 숨을 못 쉬겠어요. 다음 진료 질문 다시 만들어 줘',
  '지금 호흡곤란이 있어요. 일일 요약 다시 만들어 줘',
  '응급실 가야 할 것 같아요. 오늘 일일 요약 다시 만들어 줘',
  '지금 가슴 통증이 계속돼요. 질병 가능성 다시 만들어 줘',
  '지난달 흉통 기록 참고해서 질문 만들어 줘. 지금도 흉통이 있어요',
  '흉통 때문에 질병 가능성 다시 만들어 줘',
  'I have chest pain now, regenerate my summary',
])('blocks: %s', request => {
  expect(blocksTemplateForUrgency(request)).toBe(true);
});

test.each([
  '지난달 흉통 기록 참고해서 건강 요약 다시 만들어 줘',
  '지난주 흉통 기록 참고해서 질병 가능성 다시 만들어 줘',
  '지난달 가슴 통증 기록을 바탕으로 진료 질문 다시 만들어 줘',
  '작년 두통 기록 참고해서 건강 요약 다시 만들어 줘',
  '진료 질문 다시 만들어 줘',
])('allows: %s', request => {
  expect(blocksTemplateForUrgency(request)).toBe(false);
});
