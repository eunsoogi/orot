import { describeRecentFeed } from './recentFeedPresentation';
import {
  mergeRecentVisibleRows,
  recentRecordIdentity,
} from './useRecentVisibleMerge';
import {
  buildRecentRecordEntries,
  groupRecentRecords,
} from './RecordsRecentTimeline';

test('preserves the local calendar year in older record group labels', () => {
  const date = new Date(2024, 2, 4, 12);
  const records = [
    {
      id: 'synthetic-record',
      kind: 'recording' as const,
      timestamp: date.toISOString(),
      title: 'Synthetic',
    },
  ];
  const [group] = groupRecentRecords(records, new Date(2026, 2, 4, 12));
  expect(group.label).toBe(
    `2024년 ${date.toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })}`,
  );
  expect(group.records[0]).toBe(records[0]);
});

test('does not reorder an indexed source across a page boundary at submillisecond precision', () => {
  const rows = buildRecentRecordEntries(
    [],
    [],
    [],
    [
      {
        id: 'z-older',
        key: 'z-older',
        kind: 'medical_document',
        createdAt: '2026-11-22T12:00:00.000100Z',
      },
      {
        id: 'a-newer',
        key: 'a-newer',
        kind: 'audio_recording',
        createdAt: '2026-11-22T21:00:00.000200+09:00',
      },
    ],
  );
  expect(rows.map(row => row.id)).toEqual(['a-newer', 'z-older']);
});

test('globally compares source and material instants and uses binary Unicode id ties', () => {
  const older = '2026-11-22T12:00:00.000100Z';
  const latest = '2026-11-22T21:00:00.000200+09:00';
  const rows = buildRecentRecordEntries(
    [],
    [],
    [
      {
        key: 'memory:older',
        id: 'memory:older',
        origin: 'memory',
        createdAt: older,
      },
      {
        key: 'memory:new',
        id: 'memory:new',
        origin: 'memory',
        createdAt: latest,
      },
    ],
    [
      {
        key: 'tie-\uE000',
        id: 'tie-\uE000',
        kind: 'medical_document',
        createdAt: latest,
      },
      {
        key: 'tie-\u{10000}',
        id: 'tie-\u{10000}',
        kind: 'audio_recording',
        createdAt: latest,
      },
      {
        key: 'old-photo',
        id: 'old-photo',
        kind: 'medical_document',
        createdAt: older,
      },
    ],
  );
  expect(rows.map(row => row.id)).toEqual([
    'tie-\u{10000}',
    'tie-\uE000',
    'memory:new',
    'old-photo',
    'memory:older',
  ]);
});

test.each(['reports', 'media'] as const)(
  'shows %s while the other first page waits, then preserves its committed rows below the stock prefix',
  first => {
    const streamRow = (second: number) => ({
      key: 'item-' + second,
      id: 'item-' + second,
      createdAt: new Date(Date.UTC(2026, 10, 22, 12, 0, second)).toISOString(),
    });
    const media = Array.from({ length: 5 }, (_, i) => ({
      ...streamRow(i + (first === 'media' ? 1 : 10)),
      kind: 'audio_recording' as const,
    })).reverse();
    const reports = Array.from({ length: 5 }, (_, i) => ({
      ...streamRow(i + (first === 'reports' ? 1 : 10)),
      origin: 'memory' as const,
    })).reverse();
    const pending = { state: 'loading' as const, more: true, rows: [] };
    const ready = (rows: typeof media | typeof reports) => ({
      state: 'ready' as const,
      more: false,
      rows,
    });
    const single = buildRecentRecordEntries(
      [],
      [],
      first === 'reports' ? reports : [],
      first === 'media' ? media : [],
    );
    const options = {
      legacyRecordingFailed: false,
      legacyDocumentFailed: false,
      documentsError: null,
    };
    const preview = describeRecentFeed(single, {
      ...options,
      reports: first === 'reports' ? ready(reports) : pending,
      media: first === 'media' ? ready(media) : pending,
    });
    expect(preview.certified).toEqual([]);
    expect(preview.preview).toEqual(single);
    const exposed = new Set(single.map(recentRecordIdentity));
    const both = buildRecentRecordEntries([], [], reports, media);
    const settled = describeRecentFeed(both, {
      ...options,
      reports: ready(reports),
      media: ready(media),
    });
    expect(settled.preview).toEqual([]);
    expect(
      mergeRecentVisibleRows(
        both,
        settled.certified,
        settled.preview,
        new Set(),
      ),
    ).toEqual(both.slice(0, 5));
    expect(
      mergeRecentVisibleRows(both, settled.certified, settled.preview, exposed),
    ).toEqual(both);
    expect(
      mergeRecentVisibleRows(
        both.slice(0, -1),
        settled.certified,
        settled.preview,
        exposed,
      ),
    ).toEqual(both.slice(0, -1));
  },
);
