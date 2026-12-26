import '../../../test-support/mocks/unlockedDevice';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import type { EvidenceReference } from '@orot/agent-runtime';
import { createRecordRepository } from '@orot/storage';
import { appointment } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createArchivedCitationService } from '../../aiFeatures/integration/archivedCitationService';
import { createConversationArtifactDiscovery } from '../../aiFeatures/integration/conversationArtifactDiscovery';
import { createResearchArtifactDiscovery } from '../../aiFeatures/integration/researchArtifactDiscovery';
import { createSummaryArtifactDiscovery } from '../../aiFeatures/integration/summaryArtifactDiscovery';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import type { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { firstDisplayablePossibility } from '../../generatedReports/firstDisplayablePossibility';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import { selectPossibilityCandidates } from '../../generatedReports/selectPossibilityCandidates';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/testSupport/localEvidenceTestSupport';
import { SqlCipherAgentMemoryStorage } from '../agentMemoryStorage';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { createResearchArtifactStorage } from '../researchArtifactStorage';
import { guardedNativeDatabase } from '../protectedReadEpoch';
import { createSymptomSummaryStorage } from '../symptomSummaryStorage';
import { setup } from './conversationHistoryDisplayFixture';

export const savedAnswer = 'First\nSecond\nThird\nFourth\nFifth';
export const savedAt = '2026-10-05T00:00:00.000Z';
let offset = 0;
const ranges = savedAnswer.split('\n').map(line => {
  const bounds = [offset, offset + line.length] as const;
  offset += line.length + 1;
  return bounds;
});
export const possibilityOriginal = {
  version: 1 as const,
  revision: fingerprint([1, savedAnswer, ranges]),
  ranges,
};

type Fixture = Awaited<ReturnType<typeof setup>>;

/** Every kind of saved report, each citing the same synthetic record: a
 * current and an older Disease Possibility answer, a Visit Questions answer,
 * and a standalone Disease Possibility and Health Record Summary. `change`
 * runs on the app's own connection, then the database is closed and reopened.
 * `recordId` names the cited record, for a sync that owns its ID. */
export async function withSavedReports(
  change: (fixture: Fixture) => Promise<unknown>,
  verify: (reopened: Awaited<ReturnType<typeof reopen>>) => Promise<void>,
  recordId?: string,
) {
  const directory = mkdtempSync(join(tmpdir(), 'saved-reports-'));
  const path = join(directory, 'reports.sqlite');
  try {
    const f = await setup(path, undefined, recordId);
    try {
      await saveReports(f);
      await change(f);
    } finally {
      f.close();
    }
    const connection = createHealthEvidenceTestDatabase(path);
    try {
      await verify(await reopen(guardedNativeDatabase(connection.database)));
    } finally {
      connection.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function saveReports(f: Fixture) {
  const common = {
    answer: savedAnswer,
    entryIntent: 'possibilities' as const,
    sources: [f.personal],
    citations: [f.personal.reference],
  };
  await f.save('typed', { ...common, possibilityOriginal });
  await f.save('legacy', common);
  await f.repository.put('appointment', appointment);
  const revision = fingerprint(
    await f.repository.get('appointment', appointment.id),
  );
  const source = {
    ...f.personal.reference,
    sourceId: appointment.id,
    evidenceId: appointment.id,
    sourceRevision: revision,
    evidenceRevision: revision,
  };
  await f.save('visit', {
    answer: savedAnswer,
    sources: [
      f.personal,
      {
        reference: source,
        records: [{ kind: 'appointment', id: appointment.id, revision }],
      },
    ],
    citations: [f.personal.reference],
    visitQuestions: {
      appointmentId: appointment.id,
      source,
      candidates: [
        {
          identity: { id: 'visit-question' },
          questionText: 'Saved synthetic question',
          rationale: 'Saved synthetic reason',
          priority: 'important',
          citations: [],
        },
      ],
    },
  });
  const { hypotheses } = f.saved.analysis;
  await f.summaryStorage.append({
    ...f.saved,
    id: 'standalone-possibility',
    analysis: {
      hypotheses: hypotheses.map(section => ({
        ...section,
        title: 'Saved title',
        summary: 'Saved possibility text',
        uncertainty: 'Saved limits',
      })),
    },
  });
  await f.summaryStorage.append({ ...f.saved, id: 'health-summary' });
  // The shared fixture cites a period; bind the same record directly as well.
  for (const id of ['standalone-possibility', 'health-summary'])
    await f.db.execute(
      "INSERT OR IGNORE INTO symptom_summary_sources VALUES (?, 'health_observation', ?)",
      [id, f.inside.id],
    );
}

async function reopen(database: ReturnType<typeof guardedNativeDatabase>) {
  const repository = createRecordRepository(database);
  const state = { owner: true };
  const storage = createConversationArtifactStorage(
    database,
    () => state.owner,
  );
  await storage.currentGeneration();
  // No surface may open model, source or generation data to show saved text.
  const unopened = jest.fn(async (): Promise<AiFeatureLocalData> => {
    throw new Error('Saved text must not open generation data.');
  });
  const reader = createGeneratedReportReader(
    database,
    { data: unopened, records: jest.fn(async () => repository) },
    () => state.owner,
  );
  const summaries = createSymptomSummaryStorage(database);
  const research = createResearchArtifactStorage(database);
  const data: AiFeatureLocalData = {
    openConversationArtifactStorage: async () => storage,
    repository: createLocalHealthEvidenceRepository(database),
    loadMemoryRecords: () =>
      new SqlCipherAgentMemoryStorage(database).listRecords(),
    // A changed source also queues its search index for a rebuild.
    loadStaleArtifacts: async () => [{ kind: 'health_observation' }],
    conversationArtifactDiscovery: async (
      registry: LocalEvidenceReferenceRegistry,
    ) =>
      createConversationArtifactDiscovery({
        database,
        storage,
        registry,
        data,
      }),
    researchArtifactDiscovery: async () =>
      createResearchArtifactDiscovery(research),
    summaryArtifactDiscovery: async (
      registry: LocalEvidenceReferenceRegistry,
    ) =>
      createSummaryArtifactDiscovery({
        database,
        storage: summaries,
        registry,
        data,
      }),
  } as unknown as AiFeatureLocalData;
  const archive = createArchivedCitationService(async () => data);
  return {
    database,
    repository,
    storage,
    summaries,
    research,
    data,
    state,
    unopened,
    /** The Records body, or why there is none. */
    async records(id: string) {
      const row = (await reader.list()).find(item => item.id === id);
      if (!row) return 'not listed';
      if (row.unavailable) return 'listed as unavailable';
      const controller = new AbortController();
      try {
        const detail = await reader.read(row, controller.signal, jest.fn());
        return detail ? JSON.stringify(detail) : 'no body';
      } finally {
        controller.abort();
      }
    },
    async conversation(id: string) {
      const [row] = await storage.readSessionPresentationMany('selected', 0, [
        id,
      ]);
      return row?.status === 'complete' ? row : null;
    },
    async overviewPossibility() {
      const found: { id?: string } = {};
      await database.transaction(async tx => {
        found.id = (
          await firstDisplayablePossibility(
            tx,
            database,
            await selectPossibilityCandidates(tx, undefined, 'overview'),
            () => true,
          )
        )?.value.original.id;
      });
      return found.id;
    },
    /** One cited source of a result, or `link` inside that opened source. */
    async tapFirstSource(id: string, ordinal = 0, link?: EvidenceReference) {
      const { signal } = new AbortController();
      const target = {
        sessionId: 'selected',
        sessionVersion: 0,
        turnId: id,
        createdAt: savedAt,
      };
      const opened = await archive.resolve(target, ordinal, signal);
      return opened?.kind === 'detail'
        ? archive.read(opened.owner, link ?? opened.reference, signal)
        : null;
    },
  };
}
