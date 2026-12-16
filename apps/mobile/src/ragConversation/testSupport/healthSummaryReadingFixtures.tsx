import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import { HealthSummaryCard } from '../HealthSummaryCard';
import type { HealthSummaryResult } from '../healthSummary';
import { reference } from '../../diseaseHypotheses/testSupport/taskTestSupport';
import { savedHealthSummary } from './reportA2UIFixtures';
import { PUBLIC_WEB_SOURCE_ID } from '../../externalMedicalEvidence/publicWebSources';

/** Shared synthetic Health Record Summary fixtures and tree helpers for the
 * summary reading-layout tests. */
/** A rendered host element, as returned by the screen queries. */
export type ReactTestInstance = ReturnType<typeof screen.getByTestId>;

/** Synthetic records only: no real health data, names or URLs of a person. */
export const longTitle =
  '합성 수면 시간과 취침 시각, 주말과 평일의 차이를 함께 본 아주 긴 섹션 제목';
export const longParagraph = Array.from(
  { length: 12 },
  (_, index) => `합성 문단 문장 ${index + 1}은 기록된 값만 다시 말해요.`,
).join(' ');
export const second: EvidenceReference = {
  ...reference,
  sourceId: 'record-2',
  evidenceId: 'evidence-2',
  locator: { kind: 'structured_record', recordId: 'record-2' },
  effectiveTime: '2026-10-03T00:00:00.000Z',
};
export const third: EvidenceReference = {
  ...reference,
  sourceId: 'record-3',
  evidenceId: 'evidence-3',
  locator: { kind: 'structured_record', recordId: 'record-3' },
  effectiveTime: '2026-10-04T00:00:00.000Z',
};
export const longWebTitle =
  '합성 공개 웹 문서 제목은 스물두 글자보다 훨씬 길어서 예전에는 잘렸어요 https://example.org/synthetic/very/long/path';
export const web = {
  ...reference,
  sourceKind: 'external_medical' as const,
  sourceId: PUBLIC_WEB_SOURCE_ID,
  evidenceId: 'web-1',
  locator: {
    kind: 'public_web_search',
    sources: [
      { title: longWebTitle, url: 'https://example.org/synthetic/page' },
    ],
  },
} as EvidenceReference;

export function summary(
  overrides: Partial<HealthSummaryResult['analysis']> = {},
  extra: Partial<HealthSummaryResult> = {},
): HealthSummaryResult {
  return {
    reference: {
      summaryId: 'synthetic',
      window: {
        fromInclusive: '2026-10-01',
        toExclusive: '2026-10-08',
        timeZone: 'Asia/Seoul',
      },
    },
    analysis: {
      hypotheses: [
        {
          title: longTitle,
          summary: longParagraph,
          uncertainty: '합성 불확실성',
          missingData: ['합성 빠진 기록'],
          supportingEvidence: [reference, second],
          contraryEvidence: [third],
        },
        {
          title: '합성 활동량',
          summary: '합성 활동 요약',
          uncertainty: '',
          missingData: [],
          supportingEvidence: [],
          contraryEvidence: [],
        },
      ],
      savedSummary: savedHealthSummary,
      ...overrides,
    },
    ...extra,
  };
}

export const flat = (node: ReactTestInstance) =>
  (StyleSheet.flatten(node.props.style) ?? {}) as Record<string, unknown>;

/** Every host element below `root`, in render (reading) order. */
export function hosts(root: ReactTestInstance): ReactTestInstance[] {
  const found: ReactTestInstance[] = [];
  const walk = (node: ReactTestInstance) => {
    for (const child of node.children)
      if (typeof child !== 'string') {
        found.push(child);
        walk(child);
      }
  };
  walk(root);
  return found;
}

/** Host texts in reading order, without nested duplicates. */
export function readingOrder(root: ReactTestInstance) {
  return hosts(root)
    .filter(node => node.type === 'Text')
    .filter(
      node =>
        !(node.parent && hostTextAncestor(node.parent as ReactTestInstance)),
    )
    .map(node => textOf(node));
}
function hostTextAncestor(node: ReactTestInstance | null): boolean {
  for (let at = node; at; at = at.parent) if (at.type === 'Text') return true;
  return false;
}
function textOf(node: ReactTestInstance): string {
  return node.children
    .map((child: string | ReactTestInstance) =>
      typeof child === 'string' ? child : textOf(child),
    )
    .join('');
}

export function renderCard(
  result: HealthSummaryResult,
  onOpenSource = jest.fn(),
) {
  return render(
    <HealthSummaryCard
      result={result}
      presentation="reader"
      testIDPrefix="overview-artifact-health-summary"
      onOpenSource={onOpenSource}
      onLinkError={jest.fn()}
    />,
  );
}
