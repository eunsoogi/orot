import { createManualHistoryRepository } from '@orot/storage';
import { fingerprint } from '../../../aiFeatures/integration/evidenceUtils';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createBoundedVisitQuestionChunkBuilder } from '../boundedEvidenceChunks';
import { loadCitedSource, type CitedSourcePorts } from '../citedSource';
import { mapMemoryHitToVisitQuestionEvidence } from '../evidence';
import { localEvidenceFingerprint } from '../localEvidenceFingerprint';
import type { VisitQuestionEvidenceItem } from '../taskContract';
import { visitHealthFixture } from '../testSupport/healthContextFixture';

type Fixture = Awaited<ReturnType<typeof visitHealthFixture>>;
const id = 'period-observation';
const noRecords = async () => [];
const row = (f: Fixture) => f.records.get('health_observation', id);
const remove = (f: Fixture) => f.records.delete('health_observation', id);
const change = (f: Fixture) =>
  f.records.put('health_observation', {
    ...f.observation,
    value: { kind: 'quantity', amount: 95, unit: 'count/min' },
  });

const cite = (
  evidenceId: string,
  revision: string,
  sourceRevision: string,
  locator: object,
) =>
  ({
    sourceKind: 'personal_record',
    ...{ sourceId: evidenceId, sourceRevision },
    ...{ evidenceId, evidenceRevision: revision, locator },
    ...{ effectiveTime: null, reviewState: 'unreviewed', content: '합성' },
  }) as VisitQuestionEvidenceItem;

/** What an earlier AI answer stores for a record that it cited. */
const answerCites = async (f: Fixture) =>
  cite(id, fingerprint(await row(f)), fingerprint({ id }), {
    kind: 'local_record',
  });

async function withPorts(
  run: (f: Fixture, ports: CitedSourcePorts) => Promise<void>,
) {
  const f = await visitHealthFixture();
  const data = createLocalEvidenceData(f.database);
  try {
    await run(f, {
      repository: Object.assign(Object.create(f.records), {
        manualHistory: createManualHistoryRepository(f.database),
      }),
      buildChunks: createBoundedVisitQuestionChunkBuilder(async () => data),
    });
  } finally {
    f.close();
  }
}

const outcomes = [
  ['is unchanged', async () => undefined, undefined],
  ['changed', change, 'evidence_changed'],
  ['was deleted', remove, 'source_deleted'],
] as const;

describe.each(outcomes)('a cited record that %s', (_state, act, refused) => {
  const expected = refused
    ? { refused }
    : { metadata: { recordKind: 'health_observation' } };

  test('is judged by the version that an earlier AI answer names', () =>
    withPorts(async (f, ports) => {
      const item = await answerCites(f);
      await act(f);
      expect(await loadCitedSource(ports, item)).toMatchObject(expected);
    }));

  test('is judged by the version that a visit read names', () =>
    withPorts(async (f, ports) => {
      const current = await loadCitedSource(ports, await answerCites(f));
      if ('refused' in current) throw new Error(current.refused);
      expect(current.item.evidenceRevision).toBe(
        localEvidenceFingerprint(await row(f)),
      );
      await act(f);
      expect(await loadCitedSource(ports, current.item)).toMatchObject(
        expected,
      );
    }));

  test('decides for the overview that was made from it', () =>
    withPorts(async (f, ports) => {
      const overview = cite('overview', 'version', 'version', {
        kind: 'health_overview',
        topic: 'sensor_summary',
        references: [await answerCites(f)],
      });
      await act(f);
      const loaded = await loadCitedSource(ports, overview);
      if (refused) expect(loaded).toEqual({ refused });
      // The save checks the members, and the question keeps the overview.
      else
        expect(loaded).toMatchObject({
          item: overview,
          metadata: { members: [{ item: { evidenceId: id } }] },
        });
    }));
});

test('an entered history entry is current, corrected or deleted', () =>
  withPorts(async (f, ports) => {
    const history = createManualHistoryRepository(f.database);
    const input = {
      ...{ kind: 'note' as const, title: '합성 기록', details: '합성 내용' },
      effectiveDate: { status: 'unknown' as const },
    };
    const entry = await history.create(input);
    const version = fingerprint(await history.getEvidence(entry.id));
    const item = cite(entry.id, version, version, { kind: 'manual_history' });
    expect(await loadCitedSource(ports, item)).toMatchObject({
      item,
      metadata: { manualHistory: { id: entry.id, revision: version } },
    });
    const next = await history.correct(entry.id, {
      ...input,
      details: '합성 다른 내용',
    });
    expect(await loadCitedSource(ports, item)).toEqual({
      refused: 'evidence_changed',
    });
    await history.delete(next.id);
    expect(await loadCitedSource(ports, item)).toEqual({
      refused: 'source_deleted',
    });
  }));

test('a remembered note is current only in the version that was cited', () =>
  withPorts(async (f, ports) => {
    const memory = await f.memory();
    const evidenceId = await memory.remember({
      ...{ memoryKey: 'note', kind: 'preference', importance: 0.8 },
      text: '합성 아침 진료를 선호합니다',
      provenance: {
        ...{ sourceIds: ['appointment-1'], reviewState: 'user_confirmed' },
      },
    });
    const { item } = mapMemoryHitToVisitQuestionEvidence(
      (await memory.getById(evidenceId))!,
    )!;
    const withMemory = {
      ...ports,
      memory: { getById: memory.getById.bind(memory), listRecords: noRecords },
    };
    expect(await loadCitedSource(withMemory, item)).toMatchObject({ item });
    const earlier = { ...item, evidenceRevision: 'earlier version' };
    expect(await loadCitedSource(withMemory, earlier)).toEqual({
      refused: 'evidence_changed',
    });
    await memory.close();
  }));

test('a store that cannot be read is a failure, not a changed source', () =>
  withPorts(async (f, ports) => {
    const item = await answerCites(f);
    const note = { ...item, sourceKind: 'reviewed_memory' as const };
    await expect(loadCitedSource(ports, note)).rejects.toThrow('notes');
    await expect(
      loadCitedSource(
        {
          ...ports,
          buildChunks: async () => {
            throw new Error('synthetic read failure');
          },
        },
        item,
      ),
    ).rejects.toThrow('synthetic read failure');
  }));
