import { AppState } from 'react-native';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { SqlDatabase } from '@orot/storage';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { readOverviewPossibilitySelection } from '../../../routes/overview/readOverviewPossibilitySelection';
import { installProtection } from '../../../routes/overview/testSupport/overviewPossibilityFixture';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { possibilityReportTemplate } from '../../../ragConversation/conversationReportTemplate';
import { fingerprint } from '../evidenceUtils';
import { reportObservation } from './dailyReportFailureStageFixtures';
import { memoryRecord } from './featureServiceFixtures';
import { webReference } from './publicWebEvidenceTestSupport';

export const boundarySessionId = 'boundary-session';
export const boundaryCreatedAt = '2026-10-05T00:00:00.000Z';
export const boundaryQuestion =
  '최근 기록을 바탕으로 질병 가능성 보고서를 작성해 줘.';
export { webReference };

export function buildPossibilityReportText(extra = '') {
  const template = possibilityReportTemplate();
  const bodies = [
    answer.observations + extra,
    answer.explanations,
    answer.evidence,
    answer.unknowns,
    answer.nextSteps,
  ];
  let text = `# ${template.title}\n\n`;
  const ranges = bodies.map((body, i) => {
    text += `## ${template.sections[i]}\n`;
    const start = text.length;
    text += body;
    const end = text.length;
    if (i < bodies.length - 1) text += '\n\n';
    return [start, end] as const;
  });
  return { text, ranges };
}

export async function seedReviewedMemorySource(database: SqlDatabase) {
  const mem = memoryRecord(1);
  await new SqlCipherAgentMemoryStorage(database).append(mem);
  const row = await database.execute(
    'SELECT record_json FROM agent_memory_records WHERE id=?',
    [mem.id],
  );
  const parsed = JSON.parse(String(row.rows[0]!.record_json));
  const revision = fingerprint({ text: parsed.text, meta: parsed.meta });
  const reference: EvidenceReference = {
    sourceKind: 'reviewed_memory',
    sourceId: mem.id,
    sourceRevision: revision,
    evidenceId: mem.id,
    evidenceRevision: revision,
    effectiveTime: null,
    reviewState: 'reviewed',
    locator: { kind: 'reviewed_memory', recordId: mem.id },
  };
  return {
    id: mem.id,
    revision,
    reference,
    source: {
      reference,
      records: [{ kind: 'reviewed_memory' as const, id: mem.id, revision }],
    },
  };
}

export const baseHealthReference: EvidenceReference = {
  sourceKind: 'personal_record',
  sourceId: 'local-records',
  sourceRevision: '1',
  evidenceId: reportObservation.id,
  evidenceRevision: '1',
  effectiveTime: '2026-10-02T10:00:00Z',
  reviewState: 'reviewed',
  locator: {
    kind: 'local_record',
    recordKind: 'health_observation',
    recordId: reportObservation.id,
  },
};

export async function readShownPossibilityObservations(
  database: SqlDatabase,
  sessionId: string,
) {
  const prev = AppState.currentState;
  AppState.currentState = 'active';
  installProtection();
  const db = guardedNativeDatabase(database);
  const owner = new AbortController();
  try {
    const detail = await readOverviewPossibilitySelection({
      database: db,
      activeLease: { id: sessionId, version: 0 },
      stamp: undefined,
      signal: owner.signal,
      isCurrentDatabase: value => value === db,
      retireSelection: jest.fn(),
      overviewContinuity: { owns: value => value === db },
    });
    return detail?.conversationPossibility?.sections[0]?.content;
  } finally {
    owner.abort();
    AppState.currentState = prev;
  }
}
