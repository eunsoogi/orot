import { evidenceVisualPeriod } from '../e2e/evidenceVisualPeriod';
import { presentEvidenceSource } from '../src/aiFeatures/integration/evidenceSourcePresentation';
import { parseHealthContextScope } from '../src/healthEvidence/healthContext/scope';

test('period evidence displays explicit dates and measured facts without an AI-written original', () => {
  expect(parseHealthContextScope(evidenceVisualPeriod.scope)).toEqual(
    evidenceVisualPeriod.scope,
  );
  const sections = presentEvidenceSource(evidenceVisualPeriod);
  expect(sections[0]).toMatchObject({
    title: '집계 기간',
    rows: expect.arrayContaining([
      { label: '기간', value: '2026-10-01 ~ 2026-10-03' },
    ]),
  });
  expect(sections.map(section => section.title)).toEqual([
    '집계 기간',
    '심박수 측정 출처 1',
    '체중 측정 출처 2',
  ]);
  expect(JSON.stringify(sections)).toContain('70.5 kg');
  expect(JSON.stringify(sections)).not.toContain('앱 저장 시각');
});
