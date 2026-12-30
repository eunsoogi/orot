import { describe, expect, it } from '@jest/globals';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { createSyntheticVisitQuestionFixture } from '../src';

const {
  compareSyntheticCase,
  PATHS,
} = require('../../../scripts/evaluation/visit-questions/comparison-harness.cjs');
const {
  buildComparisonReport,
} = require('../../../scripts/evaluation/visit-questions/comparison-report.cjs');
const {
  getVisitQuestionProviderConfig,
} = require('../../../scripts/evaluation/visit-questions/provider-config.cjs');
const root = path.resolve(__dirname, '../../..');
const fixture = createSyntheticVisitQuestionFixture('orot-visit-questions-eval-v1');

// Default inventory exercises the real graph offline; remote calls require the explicit CLI opt-in.
const environment = process.env.OROT_RUN_WORKFLOW_COMPARISON === '1' ? process.env : {};

describe('shared-fixture workflow comparison', () => {
  it('runs all paths and retains every cohort, quality shortfall and unmeasured counter', async () => {
    const cases = [];
    for (const testCase of fixture.cases) {
      cases.push(await compareSyntheticCase(testCase, fixture, { environment }));
    }
    const config = getVisitQuestionProviderConfig(environment);
    const report = buildComparisonReport(
      root,
      fixture,
      config,
      cases,
      process.env.OROT_COMPARISON_RAG_REVISION,
    );
    expect(cases.map((item: any) => item.caseId)).toEqual(fixture.cases.map((item) => item.caseId));
    expect(
      cases.every(
        (item: any) =>
          JSON.stringify(item.paths.map((row: any) => row.path)) === JSON.stringify(PATHS),
      ),
    ).toBe(true);
    if (config.mode === 'test-adapter') {
      expect(report.finalComparisonEligible).toBe(false);
      expect(report.evidenceClass).toBe('protocol-fixture-only');
      expect(
        cases
          .flatMap((item: any) => item.paths)
          .every((row: any) => row.metrics.token_usage.status === 'unmeasured'),
      ).toBe(true);
      expect(cases[0].paths[0].executionStatus).toBe('completed');
      expect(cases[0].paths[0].metrics.retrieval_recall).toBe(1);
      expect(cases[0].paths[0].metrics.citation_support).toBe(1);
      expect(cases[0].paths[2].executionStatus).toBe('completed');
      expect(cases[0].paths[2].metrics.retrieval_recall).toBeGreaterThan(0);
      expect(cases[2].paths[2].executionStatus).toBe('completed');
      // Production period evidence now supplies calendar scope; the dated clarification is no longer replaced by generic copy.
      expect(
        cases[2].paths[2].deliveredEvidenceIds.some((id: string) =>
          id.startsWith('health-context-'),
        ),
      ).toBe(true);
      expect(cases[2].paths[2].output.message).toContain(
        fixture.cases[2].expected.unobservedDates[0],
      );
      expect(cases[2].paths[2].metrics.useful_questions).toBe(1);
    }
    if (process.env.OROT_RUN_WORKFLOW_COMPARISON === '1') {
      writeFileSync(
        path.resolve(root, process.env.OROT_COMPARISON_OUTPUT!),
        `${JSON.stringify(report, null, 2)}\n`,
      );
      expect(report.executionStatus).toBe('completed');
    }
  });
});
