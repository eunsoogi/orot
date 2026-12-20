import type { EvidenceItem } from '@orot/agent-runtime';
import { record } from '../testSupport/structuredPossibilityReportFixture';
import { ownedConsultedCalendarMessage } from '../consultedPossibilityCalendar';
import { compactRoutedHealthEvidence } from '../compactRoutedHealthEvidence';

const period = {
  fromInclusive: '2026-10-01T00:00:00Z',
  toExclusive: '2026-10-15T00:00:00Z',
  timeZone: 'Asia/Seoul',
};
const marker = 'health_context: ';
const content = (value: unknown) => marker + JSON.stringify(value);
const facts = (topic: string) => ({
  topic,
  period,
  calendarDays: 14,
  partialDates: ['2026-10-14'],
  limitations: topic === 'medications' ? [] : ['합성 기록'],
  ...(topic === 'measurements' && {
    quantities: [
      { concept: 'body_mass', unit: 'kg', minimumSample: 0, latest: null },
    ],
  }),
  ...(topic === 'symptoms' && {
    symptoms: { latest: [{ note: '합성 증상', at: '2026-10-14' }] },
  }),
});
const topics = ['medications', 'measurements', 'activity', 'sleep', 'symptoms'];
const records = topics.map((topic, index): EvidenceItem => ({
  ...record,
  evidenceId: 'synthetic-health-' + index,
  sourceKind: 'personal_record',
  content: content(facts(topic)),
}));
const owns = (item: EvidenceItem) => records.includes(item);
function fixture() {
  const evidence = records.map(
    ({ content: original, sourceKind, reviewState }) => ({
      content: original as unknown,
      sourceKind,
      reviewState,
    }),
  );
  const found = records[1]!;
  const [projected] = compactRoutedHealthEvidence(
    [{ evidenceId: found.evidenceId, content: found.content }],
    [found],
    owns,
  ) as Array<{ content: unknown }>;
  evidence[1]!.content = projected!.content;
  return {
    question: '합성 질문',
    coverage: [
      { sourceKind: 'personal_record', returnedCount: 5, gaps: ['합성 부분'] },
    ],
    dayTableLayout: 'Use exact existing day tables.',
    evidence,
  };
}
const byteLength = (str: string) =>
  encodeURIComponent(str).replace(/%[\dA-F]{2}/gu, 'x').length;
test('factors only exact owned periods without changing restored facts, order, review state or coverage', () => {
  const body = fixture();
  const issued = JSON.stringify(body);
  const text = ownedConsultedCalendarMessage(body, records, owns);
  expect(byteLength(text)).toBeLessThan(byteLength(issued));
  const output = JSON.parse(text);
  expect(output.healthContextShared).toMatchObject({
    period,
    calendarDays: 14,
  });
  expect(output.coverage).toEqual(body.coverage);
  expect(output.question).toBe(body.question);
  expect(
    output.evidence.map((row: { sourceKind: string }) => row.sourceKind),
  ).toEqual(body.evidence.map(row => row.sourceKind));
  for (const [index, row] of output.evidence.entries()) {
    const original = JSON.parse(records[index]!.content.slice(marker.length));
    expect({
      ...output.healthContextShared,
      ...row.content.health_context,
    }).toEqual(original);
    expect(row).not.toHaveProperty('evidenceId');
    expect(row.reviewState).toBe(body.evidence[index]!.reviewState);
  }
  expect(JSON.stringify(body)).toBe(issued);
});
test('retains the exact issued wire for a retired witness, missing ownership or a mixed document', () => {
  const body = fixture();
  for (const current of [
    undefined,
    (item: EvidenceItem) => item !== records[2],
  ]) {
    expect(ownedConsultedCalendarMessage(body, records, current)).toBe(
      JSON.stringify(body),
    );
  }
  const document = { ...record, content: 'sealed document content' };
  const mixed = {
    ...body,
    evidence: [
      ...body.evidence,
      { sourceKind: document.sourceKind, content: document.content },
    ],
  };
  expect(
    ownedConsultedCalendarMessage(mixed, [...records, document], () => true),
  ).toBe(JSON.stringify(mixed));
});
test('retains the exact original across different/missing calendars, a changed packed value or ambiguous format', () => {
  const body = fixture();
  const next = {
    ...records[4]!,
    content: content({
      ...facts('symptoms'),
      period: { ...period, timeZone: 'UTC' },
    }),
  };
  const itemSet = [...records.slice(0, 4), next];
  const unequal = {
    ...body,
    evidence: [
      ...body.evidence.slice(0, 4),
      { ...body.evidence[4], content: next.content },
    ],
  };
  expect(ownedConsultedCalendarMessage(unequal, itemSet, () => true)).toBe(
    JSON.stringify(unequal),
  );
  const forged = {
    ...body,
    evidence: body.evidence.map((row, index) =>
      index === 1
        ? {
            ...row,
            content: {
              health_context: { ...facts('measurements'), unit: 'g' },
            },
          }
        : row,
    ),
  };
  expect(ownedConsultedCalendarMessage(forged, records, owns)).toBe(
    JSON.stringify(forged),
  );
  const ambiguous = { ...body, healthContextShared: { period } };
  expect(ownedConsultedCalendarMessage(ambiguous, records, owns)).toBe(
    JSON.stringify(ambiguous),
  );
  const single = { ...body, evidence: [body.evidence[0]] };
  expect(ownedConsultedCalendarMessage(single, [records[0]!], owns)).toBe(
    JSON.stringify(single),
  );
});

test('packs the same Unicode wire without a TextEncoder runtime global', () => {
  const body = { ...fixture(), question: '합성 건강 기록 🗓️' };
  const original = JSON.stringify(body);
  const witness = Object.getOwnPropertyDescriptor(globalThis, 'TextEncoder');
  Object.defineProperty(globalThis, 'TextEncoder', {
    configurable: true,
    value: undefined,
  });
  try {
    const result = ownedConsultedCalendarMessage(body, records, owns);
    expect(byteLength(result)).toBeLessThan(byteLength(original));
    expect(JSON.parse(result).healthContextShared).toMatchObject({ period });
  } finally {
    if (witness) Object.defineProperty(globalThis, 'TextEncoder', witness);
    else Reflect.deleteProperty(globalThis, 'TextEncoder');
  }
});
