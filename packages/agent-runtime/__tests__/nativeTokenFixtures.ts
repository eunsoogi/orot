// Synthetic text only. The same four shapes as the host measurement in #3920:
// Korean prose, Korean daily lines, a numeric pipe table and verbose JSON rows.

const pad = (value: number) => String(value).padStart(2, '0');
const day = (n: number) => `2026-${pad(9 + Math.floor(n / 30))}-${pad((n % 30) + 1)}`;
const days = (count: number) => Array.from({ length: count }, (_, n) => n);

export const koreanProse =
  '지난 한 달 동안 수면 시간이 평소보다 짧아졌고 아침에 일어나면 피로가 남아 있다고 느꼈습니다. ' +
  '혈압약은 매일 아침 식사 후에 복용하고 있으며 지난주 화요일에 한 번 빠뜨렸습니다. ' +
  '오후에 가벼운 두통이 세 번 있었고 물을 마시고 쉬면 한 시간 안에 나아졌습니다. ' +
  '다음 진료에서는 수면과 두통이 약과 관련이 있는지 여쭤보고 싶습니다.';

export const koreanLines = (count: number) =>
  days(count)
    .map(
      (n) =>
        `${day(n)} 수면 ${6 + (n % 2)}시간 ${(n * 7) % 60}분, 안정 시 심박 ${58 + (n % 9)}회/분, 걸음 ${6000 + ((n * 431) % 5000)}보`,
    )
    .join('\n');

export const numericTable = (count: number) =>
  'date|sleep_min|rhr|steps\n' +
  days(count)
    .map((n) => `${day(n)}|${360 + ((n * 7) % 90)}|${58 + (n % 9)}|${6000 + ((n * 431) % 5000)}`)
    .join('\n');

export const verboseJson = (count: number) =>
  '[' +
  days(count)
    .map(
      (n) =>
        `{"sourceKind":"observation","sourceId":"observation-${1000 + n}","effectiveDate":"${day(n)}","sleepDurationMinutes":${360 + ((n * 7) % 90)},"restingHeartRateBeatsPerMinute":${58 + (n % 9)},"stepCount":${6000 + ((n * 431) % 5000)},"reviewState":"confirmed"}`,
    )
    .join(',') +
  ']';

/** Native prompt counts of these exact texts, measured on a Mac host with the
 * shared Swift count path that the send-time check also uses (see the PR). */
export const nativeFixtures = [
  { name: 'korean_prose', text: koreanProse, native: 103 },
  { name: 'korean_lines_30d', text: koreanLines(30), native: 1199 },
  { name: 'table_30d', text: numericTable(30), native: 706 },
  { name: 'verbose_json_30d', text: verboseJson(30), native: 1839 },
  { name: 'korean_lines_90d', text: koreanLines(90), native: 3601 },
  { name: 'table_200d', text: numericTable(200), native: 4652 },
] as const;

/** Fixed native costs measured with the fixtures: empty instructions and no tools. */
export const nativeEmptyInstructions = 46;
export const nativeNoTools = 1;
