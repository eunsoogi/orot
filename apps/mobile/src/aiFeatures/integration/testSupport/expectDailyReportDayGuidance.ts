import type { DailyReportOutput } from '@orot/domain';

type Claim = DailyReportOutput['supportedContext'][number];

const quiet = '확인한 기록에서 눈여겨볼 변화나 예외는 찾지 못했어요.';

/** Shared assertions for the primary Daily Summary on synthetic exception,
 * routine, unjudged and sparse days. Each primary claim must stay cited, the
 * card must not assert normality or a medication change, and tomorrow's
 * actions stay between one and three. */
export function expectDailyReportDayGuidance(input: {
  focus: readonly Claim[];
  text: string;
  modelInput: string;
  weights: readonly { id: string }[];
  report: DailyReportOutput;
  case: 'exception' | 'routine' | 'unjudged' | 'sparse';
}) {
  const { focus, text, modelInput, weights } = input;
  const sparse = input.case === 'sparse';
  const roles = focus.map(item => item.focus);
  const of = (role: string) =>
    focus.filter(item => item.focus === role).map(item => item.text);
  // No primary claim may assert medical normality or a medication change.
  expect(focus.map(item => item.text).join(' ')).not.toMatch(
    /정상이에요|건강해요|건강합니다|용량을 늘|용량을 줄|더 복용/,
  );
  expect(of('follow_up').length).toBeGreaterThanOrEqual(1);
  expect(of('follow_up').length).toBeLessThanOrEqual(3);
  if (input.case === 'exception') {
    // Exception day: the grouped medication exception leads, the material
    // weight change follows, the unjudgeable pulse is named, and tomorrow's
    // actions follow the same priority.
    expect(roles).toEqual([
      'takeaway',
      'change',
      'gap',
      'follow_up',
      'follow_up',
      'follow_up',
    ]);
    expect(focus[0]?.text).toContain('누락 또는 건너뜀');
    expect(text).toContain('복용 여부가 확인되지 않은');
    expect(text).not.toMatch(/NHS SPS|중복 복용을 피하도록|복용·투여를 완료/);
    expect(focus[0]?.sourceReferences).toEqual([
      { source: 'dose_event', recordId: 'missed-dose' },
      { source: 'dose_event', recordId: 'unconfirmed-dose' },
    ]);
    const change = focus.find(item => item.focus === 'change');
    expect(change?.sourceReferences).toEqual(
      expect.arrayContaining(
        weights.map(point => ({
          source: 'health_observation',
          recordId: point.id,
        })),
      ),
    );
    expect(text).toContain('과거 3일의 일별 중앙값 범위');
    expect(text).not.toContain('질병 진단 기준은 아니에요');
    expect(of('gap')[0]).toContain('최근 심박수 기록이 부족해');
    expect(of('follow_up')[0]).toContain('복용 여부를 기록');
    expect(of('follow_up')[1]).toContain('체중 측정을 한 번 더');
    expect(of('follow_up')[1]).toContain('높은 기록');
    expect(of('follow_up')[2]).toContain('심박수 측정을 기록');
    expect(text).toMatch(
      /## 먼저 살펴볼 신호[\s\S]+## 판단하기에 기록이 부족한 점[\s\S]+## 내일 해 볼 일/,
    );
  } else if (input.case === 'routine') {
    // Routine day: a cited personal-pattern judgement, not a value range.
    expect(roles).toEqual(['takeaway', 'similar', 'gap', 'follow_up']);
    expect(focus[0]?.text).toContain(
      '체중 기록은 최근 같은 출처의 관측 범위 안',
    );
    expect(focus[0]?.text).not.toMatch(/\d/);
    expect(modelInput).toContain('61 kg');
    expect(modelInput).toContain('관측된 3일');
    expect(text).not.toContain(quiet);
    expect(text).toContain('61 kg');
    expect(text).toContain('## 평소와 비슷한 점');
    expect(text).toContain('같은 출처의 과거 관측 3일');
    expect(text).toContain('60~64 kg');
    expect(focus[0]?.sourceReferences).toEqual(
      expect.arrayContaining(
        weights.map(point => ({
          source: 'health_observation',
          recordId: point.id,
        })),
      ),
    );
    expect(of('gap')[0]).toContain('최근 심박수 기록이 부족해');
    expect(
      input.report.supportedContext.some(
        item => item.section === 'history' && item.text.includes('관측된 3일'),
      ),
    ).toBe(true);
  } else {
    // Sparse day: say the day cannot be judged and name the missing record,
    // keep the observed value, and suggest building comparable history.
    expect(roles).toEqual(['takeaway', 'gap', 'follow_up']);
    expect(text).not.toContain(quiet);
    expect(focus[0]?.text).toBe(
      '오늘 기록만으로는 평소와 비슷한지 판단하기 어려워요. 비교할 같은 출처의 최근 심박수 기록이 부족해요.',
    );
    for (const item of focus)
      expect(item.sourceReferences).toEqual(
        (sparse ? ['pulse-a'] : ['pulse-a', 'pulse-b']).map(recordId => ({
          source: 'health_observation',
          recordId,
        })),
      );
    expect(of('gap')[0]).toBe(
      sparse
        ? '기록된 심박수 측정값은 101 회/분이에요.'
        : '심박수 기록은 101~102 회/분 범위였어요.',
    );
    expect(of('follow_up')[0]).toContain('같은 기기로 심박수 측정을 기록');
  }
}
