import { appointment } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { parseConversationVisitQuestionReference } from '../../ragConversation/conversationVisitQuestionReference';
import { decodeConversationArtifact } from '../conversationArtifactCodec';
import {
  VISIT_CREATED_AT,
  VISIT_SESSION_ID,
} from '../testSupport/visitBackgroundEvidenceFixture';

test('still rejects 4 citations, >5 questions, over-length text, and invalid normalized links', () => {
  const apptSource = {
    sourceKind: 'personal_record' as const,
    sourceId: appointment.id,
    evidenceId: appointment.id,
    sourceRevision: 'r1',
    evidenceRevision: 'r1',
    effectiveTime: null,
    reviewState: 'reviewed' as const,
    locator: null,
  };
  const bgItem = {
    sourceKind: 'generated_artifact' as const,
    sourceId: 'prior-1',
    evidenceId: 'prior-1',
    sourceRevision: 'g1',
    evidenceRevision: 'g1',
    effectiveTime: null,
    reviewState: 'unreviewed' as const,
    locator: { kind: 'conversation_turn', artifactId: 'prior-1' },
    content: 'Prior result summary',
  };
  const makeCitation = (id: string) => ({
    ...apptSource,
    evidenceId: id,
    content: `Evidence ${id}`,
  });
  const baseCandidate = {
    identity: { id: 'q1' },
    questionText: 'Valid question?',
    rationale: 'Valid rationale.',
    priority: 'important' as const,
    citations: [makeCitation('c1')],
  };
  const invalidPayloads = [
    {
      version: 2,
      appointmentId: appointment.id,
      source: apptSource,
      backgroundEvidence: [bgItem],
      candidates: [
        {
          ...baseCandidate,
          citations: ['c1', 'c2', 'c3', 'c4'].map(makeCitation),
          backgroundEvidenceRefs: [0],
        },
      ],
    },
    {
      version: 2,
      appointmentId: appointment.id,
      source: apptSource,
      backgroundEvidence: [bgItem],
      candidates: Array.from({ length: 6 }, (_, i) => ({
        ...baseCandidate,
        identity: { id: `q${i + 1}` },
      })),
    },
    {
      version: 2,
      appointmentId: appointment.id,
      source: apptSource,
      backgroundEvidence: [bgItem],
      candidates: [{ ...baseCandidate, questionText: 'a'.repeat(2001) }],
    },
    {
      version: 2,
      appointmentId: appointment.id,
      source: apptSource,
      backgroundEvidence: [bgItem],
      candidates: [{ ...baseCandidate, backgroundEvidenceRefs: [1] }],
    },
    {
      version: 2,
      appointmentId: appointment.id,
      source: apptSource,
      backgroundEvidence: [bgItem, { ...bgItem }],
      candidates: [{ ...baseCandidate, backgroundEvidenceRefs: [0] }],
    },
    {
      version: 2,
      appointmentId: appointment.id,
      source: apptSource,
      backgroundEvidence: [bgItem],
      candidates: [{ ...baseCandidate, backgroundEvidenceRefs: [0, 0] }],
    },
  ];
  for (const payload of invalidPayloads)
    expect(parseConversationVisitQuestionReference(payload)).toBeNull();
  expect(
    decodeConversationArtifact(
      JSON.stringify({
        id: 'turn-unbacked',
        sessionId: VISIT_SESSION_ID,
        createdAt: VISIT_CREATED_AT,
        providerId: 'p',
        modelId: 'm',
        status: 'complete',
        question: 'Q',
        answer: 'A',
        sources: [
          {
            reference: apptSource,
            records: [
              { kind: 'appointment', id: appointment.id, revision: 'r1' },
            ],
          },
        ],
        visitQuestions: {
          version: 2,
          appointmentId: appointment.id,
          source: apptSource,
          backgroundEvidence: [bgItem],
          candidates: [
            { ...baseCandidate, citations: [], backgroundEvidenceRefs: [0] },
          ],
        },
      }),
    ),
  ).toBeNull();
});
