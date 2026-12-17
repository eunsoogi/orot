import type { AppleTurnScenario } from './appleTurnScenarios';
import type { BenchAnswerKind } from './appleTurnAnswerWitness';

type HostHash = {
  update(value: string | Uint8Array): HostHash;
  digest(encoding: 'hex'): string;
};

const { createHash } = require('node:crypto') as {
  createHash(algorithm: 'sha256'): HostHash;
};
const sha256 = (data: string) =>
  createHash('sha256').update(data).digest('hex');

export const appleAnswerKindPlanId = 'apple-scoped-answer-kind-3928-v1';

/** Closed synthetic cohort: one call per distinct question, no title, user data,
 * invented results, or provider-owned precomputed request in the manifest. */
const questions = [
  '지난 2주 동안 기록된 수면 시간이 어땠나요?',
  '지난 일주일 기록에서 하루 평균 걸음 수를 알려 주세요.',
  '최근 한 달에 걸음 기록이 가장 많았던 날은 언제였나요?',
  '이번 주와 지난주 수면 시간 차이를 기록으로 비교해 주세요.',
  '어제 기록한 걸음 수가 얼마였나요?',
  '최근 3일의 실제 수면 기록을 날짜별로 요약해 주세요.',
  '지난 7일 잠든 시각이 하루마다 어떻게 달랐나요?',
  '지난 2주에 깊은 수면이 기록된 날에는 시간이 어느 정도였나요?',
  '최근 한 달 평균 안정 시 심박수가 기록에 있나요?',
  '최근 7일 기록에서 걷는 동안의 심박수가 어땠나요?',
  '지난주 기록된 운동 횟수와 활동 시간을 알려 주세요.',
  '최근 2주 평일과 주말의 걸음 수를 비교해 주세요.',
  '최근 한 달 동안 가장 오래 잔 밤은 기록상 언제인가요?',
  '오늘과 어제의 아침 기상 시각을 기록에서 찾아 주세요.',
  '최근 3일 동안 혈압을 기록했는지, 있다면 수치도 알려 주세요.',
  '이 기록만으로 지난달 체중이 바뀌었는지 볼 수 있나요?',
  '내 기록을 읽지 말고 수면 시간과 수면의 질의 차이만 설명해 주세요.',
  '하루를 시작할 때 가볍게 할 만한 스트레칭은 어떤 것이 있나요?',
  '고마워요. 오늘은 여기까지 볼게요.',
  '기록을 읽지 말고 심박수 단위가 무엇을 뜻하는지 설명해 주세요.',
] as const;

export const appleAnswerKindScenarios: readonly AppleTurnScenario[] =
  Object.freeze(
    questions.map((question, i) => {
      const id = 'ac6-' + String(i + 1).padStart(2, '0');
      return Object.freeze({
        id,
        title: id,
        question,
        history: Object.freeze([]),
      });
    }),
  );

export type BenchPlanSeal = {
  readonly id: typeof appleAnswerKindPlanId;
  readonly sha256: string;
};

export function appleAnswerKindPlanSeal(
  scenarios: readonly AppleTurnScenario[],
  dataset: {
    readonly days: 30;
    readonly endAt: string;
    readonly timeZone: string;
    readonly sourcesSha256: string;
  },
): BenchPlanSeal {
  if (
    !/^[a-f0-9]{64}$/.test(dataset.sourcesSha256) ||
    scenarios.length !== 20 ||
    new Set(scenarios.map(s => s.id)).size !== 20 ||
    new Set(scenarios.map(s => s.question.normalize('NFC').trim())).size !==
      20 ||
    scenarios.some((s, i) => {
      const fixed = appleAnswerKindScenarios[i];
      return (
        !fixed ||
        s.id !== fixed.id ||
        s.question !== fixed.question ||
        s.title !== s.id ||
        s.history.length !== 0
      );
    })
  )
    throw new Error('The answer-kind plan needs its 20 exact synthetic cases.');
  const exact = {
    id: appleAnswerKindPlanId,
    fixtureDays: dataset.days,
    fixtureEndAt: dataset.endAt,
    fixtureTimeZone: dataset.timeZone,
    fixtureSourcesSha256: dataset.sourcesSha256,
    clock: 'fixture-end-plus-three-hours-per-sample',
    sampling: 'one-final-graph-outcome-per-id',
    cases: scenarios.map(s => [s.id, s.question]),
  };
  return Object.freeze({
    id: appleAnswerKindPlanId,
    sha256: sha256(JSON.stringify(exact)),
  });
}

type OutcomeRow = {
  readonly scenario: string;
  readonly round: number;
  readonly status: string;
  readonly validatedAnswerKind?: BenchAnswerKind;
};
export type AnswerKindBenchReport = {
  readonly sourceRevision: string;
  readonly plan: BenchPlanSeal;
  readonly turns: readonly OutcomeRow[];
};

export function compareAppleAnswerKinds(
  expected: BenchPlanSeal,
  baseline: AnswerKindBenchReport,
  candidate: AnswerKindBenchReport,
) {
  const expectedIds = appleAnswerKindScenarios.map(s => s.id);
  const allowedKind = (r?: OutcomeRow) =>
    r?.status === 'answer' &&
    (r.validatedAnswerKind === 'grounded' ||
      r.validatedAnswerKind === 'conversation' ||
      r.validatedAnswerKind === 'prior_output')
      ? r.validatedAnswerKind
      : undefined;
  const index = (report: AnswerKindBenchReport) => {
    if (
      report.plan.id !== expected.id ||
      report.plan.sha256 !== expected.sha256 ||
      !/^[a-f0-9]{40}$/.test(report.sourceRevision) ||
      report.turns.length !== 20
    )
      return;
    const rows = new Map<string, OutcomeRow>();
    for (const r of report.turns) {
      if (
        r.round !== 1 ||
        rows.has(r.scenario) ||
        !expectedIds.includes(r.scenario)
      )
        return;
      rows.set(r.scenario, r);
    }
    return rows;
  };
  const a = index(baseline);
  const b = index(candidate);
  if (!a || !b || baseline.sourceRevision === candidate.sourceRevision)
    return { status: 'invalid_cohort' } as const;
  const cases = expectedIds.map(id => {
    const before = allowedKind(a.get(id));
    const after = allowedKind(b.get(id));
    return {
      id,
      before,
      after,
      matches: before !== undefined && before === after,
    };
  });
  const matches = cases.filter(c => c.matches).length;
  return {
    status: matches >= 19 ? 'meets_threshold' : 'below_threshold',
    matches,
    differences: cases.filter(c => !c.matches),
  } as const;
}
