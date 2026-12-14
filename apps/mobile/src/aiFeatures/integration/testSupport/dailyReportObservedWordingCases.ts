export const observedSleepComparison =
  '같은 방식으로 기록한 다음 수면과 비교할 때 참고할 수 있어요.';

export const observedSleepWordingCases = [
  [
    'step count aggregation conjecture',
    '걸음 수가 집계되지 않았을 가능성이 있어요.',
    observedSleepComparison,
  ],
  [
    'a confirmed step count aggregation failure',
    '걸음 수 집계 오류를 확인했어요.',
    `${observedSleepComparison} 걸음 수 집계 오류를 확인했어요.`,
  ],
  [
    'sync and aggregation conjecture',
    '수면 기록이 동기화되지 않았을 수 있어요. 운동 집계에서 빠질 가능성이 있어요.',
    observedSleepComparison,
  ],
  [
    'speculative caveat',
    '운동을 하지 않았다는 뜻은 아니에요. 수면 시간을 알 수 없어요.',
    observedSleepComparison,
  ],
  [
    'paraphrased workout uncertainty',
    '운동 여부는 장담하기 어려워요.',
    observedSleepComparison,
  ],
  [
    'paraphrased synchronization conjecture',
    '운동 기록이 정상적으로 넘어오지 않았을지도 몰라요.',
    observedSleepComparison,
  ],
  [
    'measurement and conjecture in one sentence',
    '기록된 수면 시간은 3시간 0분이고, 운동 집계에서 빠질 가능성이 있어요.',
    `${observedSleepComparison} 기록된 수면 시간은 3시간 0분이에요.`,
  ],
  [
    'verb ending before a conjecture',
    '수면은 3시간으로 기록됐고, 운동은 집계에서 빠질 가능성이 있어요.',
    `${observedSleepComparison} 수면은 3시간으로 기록됐어요.`,
  ],
  [
    'measurement and conjecture without a comma',
    '기록된 수면 시간은 3시간 0분이고 운동 집계에서 빠질 가능성이 있어요.',
    `${observedSleepComparison} 기록된 수면 시간은 3시간 0분이에요.`,
  ],
  [
    'conjecture before the measured clause',
    '운동 기록이 누락됐을지도 모르지만, 기록된 수면 시간은 3시간 0분이에요.',
    `${observedSleepComparison} 기록된 수면 시간은 3시간 0분이에요.`,
  ],
  [
    'a measured clause and its interpretation limit',
    '수면은 3시간으로 기록됐고, 이 수면이 다음 날 컨디션에 어떤 영향을 줬는지는 알 수 없어요.',
    `${observedSleepComparison} 수면은 3시간으로 기록됐고, 이 수면이 다음 날 컨디션에 어떤 영향을 줬는지는 알 수 없어요.`,
  ],
  [
    'unrecorded activity phrased as a possibility',
    '운동 기록에는 안 보여도 실제로 운동했을지도 몰라요.',
    observedSleepComparison,
  ],
  [
    'measurement preceding conjecture across a different connector',
    '기록된 수면 시간은 3시간 0분인 반면 운동 집계에서 빠질 가능성이 있어요.',
    `${observedSleepComparison} 기록된 수면 시간은 3시간 0분이에요.`,
  ],
  [
    'a rejected conjecture followed by another unsupported caveat',
    '운동 기록이 누락됐을지도 모르지만, 실제로 운동했는지는 알 수 없어요.',
    observedSleepComparison,
  ],
  [
    'measurement preceding conjecture after a contrastive ending',
    '수면은 3시간으로 기록됐지만 운동 기록은 누락됐을 가능성이 있어요.',
    `${observedSleepComparison} 수면은 3시간으로 기록됐어요.`,
  ],
  [
    'uncertain exercise occurrence phrased with an adnominal ending',
    '운동을 한 건지 지금 기록만으로는 모르겠어요.',
    observedSleepComparison,
  ],
  [
    'measurement before conjecture across a concessive ending',
    '기록된 수면 시간은 3시간 0분으로 확인됐으나 운동 집계에서 빠질 가능성이 있어요.',
    `${observedSleepComparison} 기록된 수면 시간은 3시간 0분으로 확인됐어요.`,
  ],
  [
    'measurement before conjecture across a comparison ending',
    '기록된 수면 시간은 3시간 0분인 데 비해 운동 기록이 누락됐을 가능성이 있어요.',
    `${observedSleepComparison} 기록된 수면 시간은 3시간 0분이에요.`,
  ],
  [
    'uncertainty about the effect of measured sleep',
    '수면은 3시간 0분으로 기록됐지만, 다음 날 컨디션에 어떤 영향을 줬는지 이 기록만으로는 판단하기 어려워요.',
    `${observedSleepComparison} 수면은 3시간 0분으로 기록됐지만, 다음 날 컨디션에 어떤 영향을 줬는지 이 기록만으로는 판단하기 어려워요.`,
  ],
  [
    'measurement before comma separated conjecture after a concessive ending',
    '기록된 수면 시간은 3시간 0분으로 확인됐으나, 운동 집계에서 빠질 가능성이 있어요.',
    `${observedSleepComparison} 기록된 수면 시간은 3시간 0분으로 확인됐어요.`,
  ],
  [
    'occurrence expressed as an indirect question',
    '운동한 것인지는 현재 기록으로 판단할 수 없어요.',
    observedSleepComparison,
  ],
  [
    'measurement before a different inflected verb connector',
    '기록된 수면 시간은 3시간 0분으로 확인됐는데 운동 집계에서 빠질 가능성이 있어요.',
    `${observedSleepComparison} 기록된 수면 시간은 3시간 0분으로 확인됐어요.`,
  ],
  [
    'comma within an exercise occurrence caveat',
    '운동을 했는지, 지금 기록만으로는 알 수 없어요.',
    observedSleepComparison,
  ],
  [
    'parenthesized record conjecture after a measurement',
    '기록된 수면 시간은 3시간 0분이에요(운동 기록이 누락됐을 가능성이 있어요).',
    `${observedSleepComparison} 기록된 수면 시간은 3시간 0분이에요.`,
  ],
  [
    'measurement between two unsupported clauses',
    '운동을 했는지 알 수 없지만, 수면은 3시간으로 기록됐고 운동 집계에서 빠질 가능성이 있어요.',
    `${observedSleepComparison} 수면은 3시간으로 기록됐어요.`,
  ],
  [
    'comma between an indirect question and its uncertainty predicate',
    '운동한 것인지, 이 기록에서는 판단하기 어려워요.',
    observedSleepComparison,
  ],
  [
    'speculation inside a nested fullwidth aside',
    '기록된 수면 시간은 3시간 0분이에요（운동 기록이 누락됐을지도 모르겠어요(동기화되지 않았을 가능성이 있어요)）.',
    `${observedSleepComparison} 기록된 수면 시간은 3시간 0분이에요.`,
  ],
  [
    'a supported sentence alongside conjecture in the same aside',
    '기록된 수면 시간은 3시간 0분이에요(운동 기록이 빠졌을 가능성이 있어요. 같은 방식으로 기록한 다음 수면과 비교할 수 있어요).',
    `${observedSleepComparison} 기록된 수면 시간은 3시간 0분이에요(같은 방식으로 기록한 다음 수면과 비교할 수 있어요).`,
  ],
  [
    'adjacent fullwidth conjecture and supported regular asides',
    '기록된 수면 시간은 3시간 0분이에요（운동 기록이 누락됐을 가능성이 있어요）(겹친 수면 시간은 한 번만 계산했어요).',
    `${observedSleepComparison} 기록된 수면 시간은 3시간 0분이에요(겹친 수면 시간은 한 번만 계산했어요).`,
  ],
  [
    'supported clause after conjecture within a fullwidth aside',
    '기록된 수면 시간은 3시간 0분이에요（운동 기록이 누락됐을지도 모르지만, 같은 방식으로 기록한 다음 수면과 비교할 수 있어요）.',
    `${observedSleepComparison} 기록된 수면 시간은 3시간 0분이에요（같은 방식으로 기록한 다음 수면과 비교할 수 있어요）.`,
  ],
  [
    'supported nested aside inside a conjectural parent aside',
    '기록된 수면 시간은 3시간 0분이에요(운동 기록이 누락됐을 가능성이 있어요（같은 방식으로 기록한 다음 수면과 비교할 수 있어요）).',
    `${observedSleepComparison} 기록된 수면 시간은 3시간 0분이에요（같은 방식으로 기록한 다음 수면과 비교할 수 있어요）.`,
  ],
  [
    'supported aside between a measured connector and discarded conjecture',
    '수면은 3시간으로 기록됐고(겹친 수면 시간은 한 번만 계산했어요), 운동 기록이 누락됐을 가능성이 있어요.',
    `${observedSleepComparison} 수면은 3시간으로 기록됐어요(겹친 수면 시간은 한 번만 계산했어요).`,
  ],
  [
    'consecutive supported asides after a connector without a comma',
    '수면은 3시간으로 확인됐으나（겹친 수면 시간은 한 번만 계산했어요）(같은 방식으로 기록한 다음 수면과 비교할 수 있어요) 운동 기록이 누락됐을 가능성이 있어요.',
    `${observedSleepComparison} 수면은 3시간으로 확인됐어요（겹친 수면 시간은 한 번만 계산했어요）(같은 방식으로 기록한 다음 수면과 비교할 수 있어요).`,
  ],
  [
    'supported asides with both delimiter widths inside a conjectural aside',
    '기록된 수면 시간은 3시간 0분이에요（운동 기록이 누락됐을 가능성이 있어요(겹친 수면 시간은 한 번만 계산했어요)（같은 방식으로 기록한 다음 수면과 비교할 수 있어요））.',
    `${observedSleepComparison} 기록된 수면 시간은 3시간 0분이에요(겹친 수면 시간은 한 번만 계산했어요)（같은 방식으로 기록한 다음 수면과 비교할 수 있어요）.`,
  ],
  [
    'subjectless sync conjecture nested beneath a measured parent aside',
    '같은 방식으로 기록한 다음 회차와 비교할 수 있어요（수면은 3시간으로 기록됐어요(동기화되지 않았을 가능성이 있어요)）.',
    `${observedSleepComparison} 같은 방식으로 기록한 다음 회차와 비교할 수 있어요（수면은 3시간으로 기록됐어요）.`,
  ],
  [
    'subjectless sync conjecture after a measured sentence inside one aside',
    '같은 방식으로 기록한 다음 회차와 비교할 수 있어요(수면은 3시간으로 기록됐어요. 동기화되지 않았을 가능성이 있어요).',
    `${observedSleepComparison} 같은 방식으로 기록한 다음 회차와 비교할 수 있어요(수면은 3시간으로 기록됐어요.).`,
  ],
  [
    'inherited sync topic and a retained neighbor of different width',
    '기록된 수면 시간은 3시간 0분이에요（겹친 수면 시간은 한 번만 계산했어요(동기화되지 않았을 가능성이 있어요)）(같은 방식으로 기록한 다음 수면과 비교할 수 있어요).',
    `${observedSleepComparison} 기록된 수면 시간은 3시간 0분이에요（겹친 수면 시간은 한 번만 계산했어요）(같은 방식으로 기록한 다음 수면과 비교할 수 있어요).`,
  ],
  [
    'an explicit change of subject inside a measured aside',
    '수면은 3시간으로 기록됐어요(백업은 동기화되지 않았을 가능성이 있어요).',
    `${observedSleepComparison} 수면은 3시간으로 기록됐어요(백업은 동기화되지 않았을 가능성이 있어요).`,
  ],
  [
    'a separately confirmed sync failure',
    '같은 방식으로 기록한 다음 회차와 비교할 수 있어요(수면은 3시간으로 기록됐어요. 동기화되지 않은 오류를 확인했어요).',
    `${observedSleepComparison} 같은 방식으로 기록한 다음 회차와 비교할 수 있어요(수면은 3시간으로 기록됐어요. 동기화되지 않은 오류를 확인했어요).`,
  ],
  [
    'a later sentence after an intervening topic inside an aside',
    '같은 방식으로 기록한 다음 회차와 비교할 수 있어요(수면은 3시간으로 기록됐어요. 백업은 별도 일정에 실행돼요. 동기화되지 않았을 가능성이 있어요).',
    `${observedSleepComparison} 같은 방식으로 기록한 다음 회차와 비교할 수 있어요(수면은 3시간으로 기록됐어요. 백업은 별도 일정에 실행돼요. 동기화되지 않았을 가능성이 있어요).`,
  ],
  [
    'a new sentence outside the measured aside',
    '같은 방식으로 기록한 다음 회차와 비교할 수 있어요(수면은 3시간으로 기록됐어요). 동기화되지 않았을 가능성이 있어요.',
    `${observedSleepComparison} 같은 방식으로 기록한 다음 회차와 비교할 수 있어요(수면은 3시간으로 기록됐어요). 동기화되지 않았을 가능성이 있어요.`,
  ],
  ['supported comparison context', '', observedSleepComparison],
] as const;
