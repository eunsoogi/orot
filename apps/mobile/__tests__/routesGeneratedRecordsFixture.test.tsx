import { render, screen, within } from '@testing-library/react-native';
import { GeneratedReportDetailPresentation } from '../src/generatedReports/GeneratedReportDetailPresentation';
import { GeneratedReportRows } from '../src/generatedReports/GeneratedReportRows';
import { formatDateTime } from '../src/i18n';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  seedRoutesGeneratedRecords,
  routesGeneratedRecords as ids,
} from '../e2e/routesGeneratedRecordsFixture';
import { createGeneratedReportReader } from '../src/generatedReports/readers';
import { createLocalEvidenceData } from '../src/healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../src/healthEvidence/localEvidenceRepository';
import { createSymptomSummaryStorage } from '../src/storage/symptomSummaryStorage';
import { createSummaryArtifactDiscovery } from '../src/aiFeatures/integration/summaryArtifactDiscovery';
import type { AiFeatureLocalData } from '../src/aiFeatures/integration/localData';
import { currentCanonicalEvidenceOwner } from '../src/storage/canonicalEvidenceOwner';
import { isCurrentLocalRecordRepository } from '../src/storage/secureDatabase';

jest.mock('../src/storage/canonicalEvidenceOwner');
jest.mock('../src/storage/secureDatabase', () =>
  require('../test-support/secureDatabaseMock').secureDatabaseMock(
    'isCurrentLocalRecordRepository',
  ),
);

test('real writers retain four readable generated outputs and a source-backed appointment question; deletion stays strict', async () => {
  const f = openSqliteTestDatabase(':memory:');
  try {
    await runMigrations(f.database);
    const records = createRecordRepository(f.database);
    jest.mocked(currentCanonicalEvidenceOwner).mockReturnValue(f.database);
    jest
      .mocked(isCurrentLocalRecordRepository)
      .mockImplementation(candidate => candidate === records);
    await seedRoutesGeneratedRecords(f.database, records);
    const data: AiFeatureLocalData = {
      ...createLocalEvidenceData(f.database),
      repository: createLocalHealthEvidenceRepository(f.database),
      rag: {
        index: async () => {
          throw new Error('No inference');
        },
        search: async () => {
          throw new Error('No inference');
        },
      },
      memoryStorage: { listRecords: async () => [] },
      loadMemoryRecords: async () => [],
    };
    data.summaryArtifactDiscovery = async registry =>
      createSummaryArtifactDiscovery({
        database: f.database,
        storage: createSymptomSummaryStorage(f.database),
        registry,
        data,
      });
    const reader = createGeneratedReportReader(f.database, {
      data: async () => data,
      records: async () => records,
    });
    const rows = await reader.list();
    expect(rows.map(row => row.kind).sort()).toEqual([
      'daily_report',
      'health_summary',
      'possibilities',
      'visit_questions',
    ]);
    function List() {
      return (
        <GeneratedReportRows
          rows={rows}
          pagination="idle"
          onOpen={() => {}}
          onMore={() => {}}
        />
      );
    }
    const view = await render(<List />);
    const expected = [
      ['possibilities', ids.possibilitiesText, '질병 가능성'],
      ['health_summary', ids.summaryText, '건강 기록 요약'],
      ['daily_report', ids.dailyText, '일일 요약'],
      ['visit_questions', ids.questionText, '진료 질문'],
    ] as const;
    for (const [kind, _, name] of expected) {
      const row = rows.find(item => item.kind === kind)!;
      const button = screen.getByTestId(`generated-report-${row.key}`);
      expect(within(button).getByText(name)).toBeVisible();
      expect(button.props.accessibilityLabel).toMatch(
        new RegExp(`^${name}(?:,|$)`),
      );
    }
    for (const [kind, text, name] of expected) {
      const row = rows.find(item => item.kind === kind)!;
      const detail = await reader.read(row, new AbortController().signal);
      if (!detail) throw new Error('Missing synthetic detail');
      const stable = JSON.stringify(detail);
      await view.rerender(
        <GeneratedReportDetailPresentation
          row={row}
          state={{ status: 'ready', detail, generation: 1 }}
          isCurrent={() => true}
          onRetry={() => {}}
        />,
      );
      const route = within(screen.getByTestId('generated-material-detail'));
      expect(route.getByRole('header', { name })).toBeVisible();
      expect(route.queryByRole('header', { name: '저장된 내용' })).toBeNull();
      expect(route.getByText(text)).toBeVisible();
      const instant =
        kind === 'visit_questions'
          ? detail.savedReportCreatedAt
          : row.createdAt;
      expect(instant).toBeTruthy();
      expect(
        route.getAllByText(`기록 시각: ${formatDateTime(new Date(instant!))}`),
      ).toHaveLength(1);
      expect(
        JSON.stringify(await reader.read(row, new AbortController().signal)),
      ).toBe(stable);
      if (kind === 'daily_report') {
        // A saved Daily Report renders its typed sections rather than a second flat body.
        expect(
          detail?.dailyReport?.sections.map(section => section.content),
        ).toEqual([text]);
        expect(detail?.paragraphs).toEqual([]);
      } else if (kind === 'visit_questions') {
        // The real writer's saved wording and rationale feed the shared card, not flat prose.
        expect(detail?.visitQuestions).toEqual([
          {
            id: ids.questionId,
            questionText: text,
            rationale: '합성 요약을 바탕으로 준비한 질문이에요.',
            priority: 'routine',
          },
        ]);
        expect(detail?.paragraphs).toEqual([]);
      } else {
        expect(detail?.paragraphs.join('\n')).toContain(text);
      }
    }
    await view.unmount();
    expect((await records.list('appointment'))[0]?.id).toBe(ids.appointmentId);
    expect((await records.list('visit_question'))[0]?.appointmentId).toBe(
      ids.appointmentId,
    );
    await expect(
      seedRoutesGeneratedRecords(f.database, records),
    ).rejects.toThrow('empty record stores');
    expect(await reader.list()).toEqual(rows);
    await records.delete('health_observation', ids.sourceId);
    for (const row of rows) {
      await expect(
        reader.read(row, new AbortController().signal),
      ).resolves.toBeNull();
    }
  } finally {
    jest.mocked(currentCanonicalEvidenceOwner).mockReset();
    jest.mocked(isCurrentLocalRecordRepository).mockReset();
    f.close();
  }
});
