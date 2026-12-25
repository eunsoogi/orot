import type { AgentMemoryInput } from '@orot/agent-memory';
import type { Appointment } from '@orot/domain';
import type { VisitQuestionEvidenceItem } from '../taskContract';
import { saveReviewedVisitQuestions } from '../persistence';
import { localEvidenceFingerprint } from '../evidence';
import {
  appointment,
  candidate,
  evidenceSpan,
  input,
  oldQuestion,
  repository,
  sourceRecord,
} from '../testSupport/persistenceFixtures';

describe('saving reviewed visit questions', () => {
  it('saves an edited legacy question without checking its records and keeps its stored sources', async () => {
    const legacy = oldQuestion('legacy-question', 'appointment-1');
    const store = repository({
      appointment: [appointment],
      visit_question: [legacy],
    });
    const question = {
      questionText: '이전에 정리한 내용을 다시 확인할까요?',
      rationale: '이전 질문을 의료진과 상의할 수 있어요.',
      priority: 'routine' as const,
      citations: [],
      legacySource: {
        id: legacy.id,
        revision: localEvidenceFingerprint(legacy),
      },
    };
    await saveReviewedVisitQuestions(input(store, { questions: [question] }));
    expect(store.list('visit_question')).toEqual([
      {
        ...legacy,
        questionText: question.questionText,
        rationale: question.rationale,
      },
    ]);
  });
  it('keeps the durable list when memory persistence fails and safely retries the same key', async () => {
    const store = repository({
      appointment: [appointment],
      source_record: [sourceRecord],
      evidence_span: [evidenceSpan],
    });
    const keys: string[] = [];
    const failingMemory = {
      async remember(value: AgentMemoryInput) {
        keys.push(value.memoryKey);
        throw new Error('synthetic storage failure');
      },
    };
    const first = await saveReviewedVisitQuestions(
      input(store, { memory: failingMemory }),
    );

    expect(first.memoryStatus).toBe('retry_required');
    expect(store.list('visit_question')).toHaveLength(1);
    const successfulMemory = {
      async remember(value: AgentMemoryInput) {
        keys.push(value.memoryKey);
        return 'memory-1';
      },
    };
    const second = await saveReviewedVisitQuestions(
      input(store, {
        memory: successfulMemory,
        questions: [
          {
            ...candidate,
            identity: {
              id: first.questions[0]!.id,
              expectedRevision: localEvidenceFingerprint(first.questions[0]),
            },
          },
        ],
      }),
    );

    expect(second.memoryStatus).toBe('saved');
    expect(keys).toEqual([
      'visit-question-review:appointment-1',
      'visit-question-review:appointment-1',
    ]);
    expect(store.list('visit_question')).toHaveLength(1);
  });

  it('rejects stale evidence before changing the saved list', async () => {
    const store = repository({
      appointment: [appointment],
      source_record: [sourceRecord],
      evidence_span: [{ ...evidenceSpan, text: '검사 메모 BB' }],
      visit_question: [oldQuestion('old-a', 'appointment-1')],
    });

    expect(await saveReviewedVisitQuestions(input(store))).toMatchObject({
      questions: [],
      refused: [{ id: candidate.identity!.id, reason: 'evidence_changed' }],
    });
    expect(store.list('visit_question')).toEqual([
      oldQuestion('old-a', 'appointment-1'),
    ]);
  });

  it('rejects unsupported dates added by a user edit before replacing the saved list', async () => {
    const old = oldQuestion('old-a', 'appointment-1');
    const store = repository({
      appointment: [appointment],
      source_record: [sourceRecord],
      evidence_span: [evidenceSpan],
      visit_question: [old],
    });
    const editedQuestion = {
      ...candidate,
      questionText: '2026년 11월 2일 진료에서 이 기록을 확인하면 좋을까요?',
      rationale: '진료 때 이 내용을 의료진과 확인할 수 있어요.',
    };

    expect(
      await saveReviewedVisitQuestions(
        input(store, { questions: [editedQuestion] }),
      ),
    ).toMatchObject({
      questions: [],
      refused: [{ reason: 'unsupported_value' }],
    });
    expect(store.list('visit_question')).toEqual([old]);
  });

  it('allows an edited question to refer to the current appointment date', async () => {
    const store = repository({
      appointment: [appointment],
      source_record: [sourceRecord],
      evidence_span: [evidenceSpan],
    });
    const dateQuestion = {
      ...candidate,
      questionText: '2026년 11월 1일 진료에서 이 기록을 확인하면 좋을까요?',
      rationale: '진료 때 이 내용을 의료진과 확인할 수 있어요.',
    };

    const result = await saveReviewedVisitQuestions(
      input(store, { questions: [dateQuestion] }),
    );

    expect(result.questions[0]?.questionText).toBe(dateQuestion.questionText);
  });

  it('rejects a source record deleted after review before changing the saved list', async () => {
    const store = repository({
      appointment: [appointment],
      evidence_span: [evidenceSpan],
      visit_question: [oldQuestion('old-a', 'appointment-1')],
    });

    expect(await saveReviewedVisitQuestions(input(store))).toMatchObject({
      questions: [],
      refused: [{ id: candidate.identity!.id, reason: 'source_deleted' }],
    });
    expect(store.list('visit_question')).toEqual([
      oldQuestion('old-a', 'appointment-1'),
    ]);
  });

  it('requires citations to remain current after the review screen is opened', async () => {
    const store = repository({
      appointment: [appointment],
      source_record: [sourceRecord],
      evidence_span: [evidenceSpan],
      visit_question: [oldQuestion('old-a', 'appointment-1')],
    });
    const verify = async (citations: readonly VisitQuestionEvidenceItem[]) =>
      citations.length === 0;

    expect(
      await saveReviewedVisitQuestions(
        input(store, { revalidateEvidence: verify }),
      ),
    ).toMatchObject({
      questions: [],
      refused: [{ reason: 'evidence_changed' }],
    });
    expect(store.list('visit_question')).toEqual([
      oldQuestion('old-a', 'appointment-1'),
    ]);
  });

  it('does not overwrite a list after its appointment changes during review', async () => {
    const changedAppointment = {
      ...appointment,
      status: 'cancelled',
    } as Appointment;
    const store = repository({
      appointment: [changedAppointment],
      source_record: [sourceRecord],
      evidence_span: [evidenceSpan],
      visit_question: [oldQuestion('old-a', 'appointment-1')],
    });

    await expect(saveReviewedVisitQuestions(input(store))).rejects.toThrow(
      /appointment changed/i,
    );
    expect(store.list('visit_question')).toEqual([
      oldQuestion('old-a', 'appointment-1'),
    ]);
  });
});
