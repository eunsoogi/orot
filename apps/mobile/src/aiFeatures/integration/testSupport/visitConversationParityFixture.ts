import { createRecordRepository } from '@orot/storage';
import { appointment } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { localEvidenceFingerprint } from '../../../agent/visitQuestions/evidence';
import { conversationSourceUnchanged } from '../../../agent/visitQuestions/conversationSources';
import type { VisitQuestionEvidenceItem } from '../../../agent/visitQuestions/taskContract';
import {
  firstJPEG,
  openPhotoAnalysis,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import { addMeal, runVisit } from './visitConversationEvidenceFixture';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { retainedRecords } from '../retainedMaterial';
import { createVisitQuestionSourceService } from '../visitQuestionSourceRegistration';
import { localData } from './featureServiceFixtures';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { captureConversationVisitCandidates } from '../captureConversationVisitCandidates';
import { visitConversationToolId } from '../../../agent/visitQuestions/conversationEvidenceTool';
import type { VisitConversationToolSource } from '../../../storage/conversationToolVisitSource';

export const visitTurnCreatedAt = '2026-12-07T00:00:00.000Z';

/** Shared synthetic SQLite fixture with an upcoming appointment, sent photo, and 1-3 meals. */
export async function setupVisitConversationFixture(
  mealCount: 1 | 2 | 3 = 1,
  sessionId = 'session-visit',
) {
  const f = await openPhotoAnalysis();
  await f.approve('analysis', true);
  await f.add('1', [firstJPEG]);
  const digits = ['a', 'b', 'c'] as const;
  for (let i = 0; i < mealCount; i++)
    await addMeal(f, `lunch-${i + 1}`, digits[i]);
  const records = createRecordRepository(f.archive);
  await records.put('appointment', appointment);
  const storage = createConversationArtifactStorage(f.archive);
  await storage.createSession(sessionId, await storage.currentGeneration());
  const { items, metadata } = await runVisit(f, 8);
  const photoItem = items.find(i =>
    i.sourceId.startsWith('conversation_photo:'),
  )! as VisitQuestionEvidenceItem;
  const mealItems = items.filter(i =>
    i.sourceId.startsWith('meal_record:'),
  ) as VisitQuestionEvidenceItem[];
  const validate = async (ref: VisitQuestionEvidenceItem) => {
    const meta = [...metadata.values()].find(
      m =>
        m.conversationSource &&
        `${m.conversationSource.kind}:${m.conversationSource.id}` ===
          ref.sourceId,
    );
    return meta?.conversationSource
      ? conversationSourceUnchanged(meta.conversationSource)
      : false;
  };
  const data = {
    ...localData([]).data,
    repository: {
      readRecord: async (k: Parameters<typeof records.get>[0], id: string) =>
        records.get(k, id),
    } as never,
  };
  return {
    f,
    records,
    storage,
    items,
    metadata,
    photoItem,
    mealItems,
    validate,
    data,
  };
}

export function makeVisitCandidate(
  id: string,
  citations: readonly VisitQuestionEvidenceItem[],
  kind: 'meal' | 'photo',
) {
  return {
    identity: { id },
    questionText:
      kind === 'meal'
        ? '최근 식사 기록과 관련해 진료 때 확인할 점이 있을까요?'
        : '최근 첨부한 사진과 관련해 진료 때 확인할 점이 있을까요?',
    rationale:
      kind === 'meal'
        ? '기록된 식사 내용을 진료에서 함께 확인하기 위해서예요.'
        : '첨부한 사진의 보이는 특징을 진료에서 함께 확인하기 위해서예요.',
    priority: 'important' as const,
    citations: [...citations],
  };
}

export function registerAppointmentTarget(
  registry: LocalEvidenceReferenceRegistry,
) {
  return registry.add({
    reference: {
      sourceKind: 'personal_record',
      sourceId: appointment.id,
      sourceRevision: localEvidenceFingerprint(appointment),
      evidenceId: appointment.id,
      evidenceRevision: localEvidenceFingerprint(appointment),
      locator: { kind: 'structured_record', recordId: appointment.id },
      effectiveTime: appointment.effectiveAt,
      reviewState: 'reviewed',
    },
    content: appointment.reason ?? 'visit',
    retained: retainedRecords([{ kind: 'appointment', record: appointment }]),
    readSource: async () => ({
      status: 'available',
      document: {
        sourceKind: 'personal_record',
        records: [{ kind: 'appointment', record: appointment }],
      },
    }),
    validate: async () => true,
  });
}

export function createVisitTestRegistry(
  data: Awaited<ReturnType<typeof setupVisitConversationFixture>>['data'],
) {
  const registry = new LocalEvidenceReferenceRegistry();
  const register = createVisitQuestionSourceService(
    registry,
    async () => data,
  ).registerVisitQuestionSource;
  return { registry, register };
}

export async function createRetainedVisitTurnFixture(
  kind: 'meal' | 'photo',
  model = { providerId: 'synthetic', modelId: 'synthetic-model' },
) {
  const fx = await setupVisitConversationFixture(1, 'visit-session');
  const cited = kind === 'meal' ? fx.mealItems[0]! : fx.photoItem;
  const { registry, register } = createVisitTestRegistry(fx.data);
  const target = registerAppointmentTarget(registry);
  const candidate = makeVisitCandidate(`q-${kind}`, [cited], kind);
  const captured = await captureConversationVisitCandidates({
    target,
    candidates: [candidate],
    retained: () => undefined,
    register,
    registry,
  });
  const turnId = `visit-turn-${kind}`;
  const artifact = {
    id: turnId,
    sessionId: 'visit-session',
    createdAt: visitTurnCreatedAt,
    status: 'complete' as const,
    ...model,
    question: '진료 질문을 준비해 주세요',
    answer: '준비했어요',
    sources: captured.sources,
    citations: [],
    visitQuestions: {
      appointmentId: appointment.id,
      source: captured.source,
      candidates: captured.candidates,
    },
  };
  await fx.storage.append(artifact);
  return { ...fx, registry, register, cited, artifact, turnId };
}

/** Append a synthetic `local-conversation-period` Visit meal or photo tool event into SQLite. */
export async function appendVisitToolEventFixture(
  kind: 'meal' | 'photo',
  fx: Awaited<ReturnType<typeof setupVisitConversationFixture>>,
  sessionId: string,
  callId: string,
) {
  const { rows } = await fx.f.archive.execute(
    'SELECT version FROM conversation_artifact_sessions WHERE id = ?',
    [sessionId],
  );
  const item = kind === 'meal' ? fx.mealItems[0]! : fx.photoItem;
  const reference = {
    sourceKind: 'personal_record' as const,
    sourceId: item.sourceId,
    sourceRevision: item.sourceRevision,
    evidenceId: item.evidenceId,
    evidenceRevision: item.evidenceRevision,
  };
  const dependency: VisitConversationToolSource =
    kind === 'meal'
      ? {
          kind: 'visit_tool_meal',
          reference,
          id: 'lunch-1',
          revision: item.sourceRevision,
          occurredAt: item.effectiveTime!,
        }
      : {
          kind: 'visit_tool_photo',
          reference,
          replyId: item.sourceId
            .replace('conversation_photo:', '')
            .split('#')[0]!,
          position: 1,
          revision: 'sent-jpeg-v1',
          occurredAt: item.effectiveTime!,
        };
  await fx.storage.appendToolEvent({
    sessionId,
    messageId: `msg-${callId}`,
    createdAt: visitTurnCreatedAt,
    sessionVersion: Number(rows[0]!.version),
    event: {
      version: 1,
      operationRunId: `run-${callId}`,
      callId,
      toolName: visitConversationToolId,
      order: 1,
      status: 'completed',
      inputSummary: { sourceKind: 'personal_record' },
      sources: [reference],
    },
    dependencies: [dependency],
  });
}
