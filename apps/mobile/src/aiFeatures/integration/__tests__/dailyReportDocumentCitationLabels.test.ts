// Daily Summary source links name cited imported documents for display only.
// Synthetic data only.
import type { EvidenceReference } from '@orot/agent-runtime';
import { createDailyReportIdentity } from '@orot/domain';
import { medicalDocumentLabel } from '../../../generatedReports/medicalDocumentReportDisplay';
import { dailyReportDocumentCitationLabels } from '../dailyReportDocumentCitationLabels';
import { dailyReportCitationPresentation } from '../dailyReportCitationPresentation';
import type { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import {
  makeMedicalDocumentEvidenceSpans,
  makeMedicalDocumentSourceRecord,
} from '../../../medicalDocuments/medicalDocumentImportRecords';
import { syntheticCheckupDocument } from '../../../medicalDocuments/testSupport/syntheticCheckupDocument';

const identity = createDailyReportIdentity('2035-01-01', 'Asia/Seoul');
const IMPORTED = '2035-01-01T06:00:00.000Z';
const document = syntheticCheckupDocument(
  undefined,
  'synthetic-daily-checkup.pdf',
);
const dated = {
  ...makeMedicalDocumentSourceRecord(document, IMPORTED),
  effectiveAt: '2034-12-20T00:00:00+09:00',
};
const undated = makeMedicalDocumentSourceRecord(document, IMPORTED);
const [span] = makeMedicalDocumentEvidenceSpans(document, IMPORTED);

type Entry = { source: string; kind: string; record: unknown };

function registry(entries: Entry[]) {
  const byId = new Map(entries.map((entry, index) => [`ref-${index}`, entry]));
  const readSource = jest.fn(async (reference: EvidenceReference) => {
    const entry = byId.get(reference.evidenceId)!;
    return {
      status: 'available' as const,
      document: {
        sourceKind: 'personal_record' as const,
        records: [{ kind: entry.kind, record: entry.record }],
      },
    };
  });
  return {
    sources: entries.map(
      (_entry, index) => ({ evidenceId: `ref-${index}` }) as EvidenceReference,
    ),
    readSource,
    registry: {
      resolve: (reference: EvidenceReference) => ({
        ...reference,
        locator: {
          kind: 'daily_report_source',
          source: byId.get(reference.evidenceId)!.source,
          recordId: 'synthetic',
        },
      }),
      readSource,
    } as unknown as LocalEvidenceReferenceRegistry,
  };
}

const signal = new AbortController().signal;

test('documents and their cited excerpts keep separate title, exam-date and page parts', async () => {
  const { sources, registry: fake } = registry([
    { source: 'source_record', kind: 'source_record', record: dated },
    { source: 'evidence_span', kind: 'evidence_span', record: span },
    { source: 'health_observation', kind: 'health_observation', record: {} },
  ]);
  expect(
    await dailyReportDocumentCitationLabels(sources, fake, signal),
  ).toEqual([
    ['synthetic-daily-checkup.pdf', '검사일 2034-12-20'],
    ['synthetic-daily-checkup.pdf', '검사일 2034-12-20', '1쪽'],
    undefined,
  ]);
});

test('an unconfirmed exam date is never replaced by the import time', async () => {
  const { sources, registry: fake } = registry([
    { source: 'source_record', kind: 'source_record', record: undated },
  ]);
  const [label] = (await dailyReportDocumentCitationLabels(
    sources,
    fake,
    signal,
  ))!;
  expect(label).toEqual(['synthetic-daily-checkup.pdf', '검사일 미확인']);
  expect(label?.join()).not.toContain('2035-01-01');
});

test('an excerpt without its cited document keeps the generic link', async () => {
  const { sources, registry: fake } = registry([
    { source: 'evidence_span', kind: 'evidence_span', record: span },
  ]);
  expect(
    await dailyReportDocumentCitationLabels(sources, fake, signal),
  ).toEqual([undefined]);
});

test('an excerpt is never named after another cited document', async () => {
  const other = {
    ...dated,
    id: 'synthetic-other-document',
    title: 'synthetic-other-checkup.pdf',
  };
  const { sources, registry: fake } = registry([
    { source: 'source_record', kind: 'source_record', record: other },
    { source: 'evidence_span', kind: 'evidence_span', record: span },
  ]);
  expect(
    await dailyReportDocumentCitationLabels(sources, fake, signal),
  ).toEqual([['synthetic-other-checkup.pdf', '검사일 2034-12-20'], undefined]);
});

test('repeated names keep the same parts for the link to number, and other sources are not read', async () => {
  const {
    sources,
    registry: fake,
    readSource,
  } = registry([
    { source: 'source_record', kind: 'source_record', record: dated },
    { source: 'evidence_span', kind: 'evidence_span', record: span },
    { source: 'evidence_span', kind: 'evidence_span', record: span },
    { source: 'health_observation', kind: 'health_observation', record: {} },
  ]);
  const labels = await dailyReportDocumentCitationLabels(sources, fake, signal);
  expect(labels?.slice(1, 3)).toEqual([
    ['synthetic-daily-checkup.pdf', '검사일 2034-12-20', '1쪽'],
    ['synthetic-daily-checkup.pdf', '검사일 2034-12-20', '1쪽'],
  ]);
  expect(readSource).toHaveBeenCalledTimes(3);
});

test('an aborted read gives no labels', async () => {
  const { sources, registry: fake } = registry([
    { source: 'source_record', kind: 'source_record', record: dated },
  ]);
  const controller = new AbortController();
  controller.abort();
  expect(
    await dailyReportDocumentCitationLabels(sources, fake, controller.signal),
  ).toBeUndefined();
});

test('the saved report source presentation carries the labels only when a document is cited', async () => {
  const report = { identity, observations: [], supportedContext: [] };
  const withDocument = registry([
    { source: 'source_record', kind: 'source_record', record: undated },
    { source: 'health_observation', kind: 'health_observation', record: {} },
  ]);
  expect(
    await dailyReportCitationPresentation(
      report,
      withDocument.sources,
      withDocument.registry,
      signal,
    ),
  ).toEqual({
    statistics: [],
    directSources: [0],
    otherSources: [1],
    documentLabels: [
      ['synthetic-daily-checkup.pdf', '검사일 미확인'],
      undefined,
    ],
  });
  const without = registry([
    { source: 'health_observation', kind: 'health_observation', record: {} },
  ]);
  expect(
    await dailyReportCitationPresentation(
      report,
      without.sources,
      without.registry,
      signal,
    ),
  ).toEqual({ statistics: [], directSources: [], otherSources: [0] });
});

test('the source presentation gives nothing when it is cancelled while reading document labels', async () => {
  const {
    sources,
    registry: fake,
    readSource,
  } = registry([
    { source: 'source_record', kind: 'source_record', record: dated },
    { source: 'evidence_span', kind: 'evidence_span', record: span },
  ]);
  const controller = new AbortController();
  const read = readSource.getMockImplementation()!;
  readSource.mockImplementation(async (...args) => {
    controller.abort();
    return read(...args);
  });
  expect(
    await dailyReportCitationPresentation(
      { identity, observations: [], supportedContext: [] },
      sources,
      fake,
      controller.signal,
    ),
  ).toBeUndefined();
  expect(readSource).toHaveBeenCalledTimes(1);
});

test('display joins use spaces without changing an imported document title', () => {
  expect(
    medicalDocumentLabel({
      title: '합성·검진.pdf',
      examDate: '2034-12-20',
      page: 1,
    }),
  ).toBe('합성·검진.pdf 검사일 2034-12-20 1쪽');
});
