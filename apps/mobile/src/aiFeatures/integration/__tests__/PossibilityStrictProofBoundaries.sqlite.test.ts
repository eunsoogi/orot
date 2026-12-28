import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/ownedMemoryDatabase';
import type { EvidenceReference } from '@orot/agent-runtime';
import { createRecordRepository } from '@orot/storage';
import { withReopenableDatabase } from '../../../../test-support/withMigratedDatabase';
import {
  acceptPossibilityCreation,
  armPossibilityAttempt,
  forwardPossibilityCreation,
  storePossibilityOriginal,
} from '../../../conversationTools/possibilityOriginalReceipt';
import { storeOverviewPossibilityOriginal } from '../../../conversationTools/overviewPossibilityOriginal';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { selectPossibilityCandidates } from '../../../generatedReports/selectPossibilityCandidates';
import { fingerprint } from '../evidenceUtils';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import {
  baseHealthReference,
  boundaryCreatedAt,
  boundaryQuestion,
  boundarySessionId,
  buildPossibilityReportText,
  seedReviewedMemorySource,
  webReference,
} from '../testSupport/possibilityProofBoundaryFixture';

jest.setTimeout(60_000);

test.each(['memory', 'literature', 'web', 'no-proof'] as const)(
  'saved-report tool, bookmark, and quantity correction refuse %s reports',
  async kind => {
    await withReopenableDatabase(async conn => {
      const repo = createRecordRepository(conn.database);
      const at = '2026-10-02T10:00:00Z';
      const obs = {
        ...reportObservation,
        effectiveAt: at,
        recordedAt: at,
        ingestedAt: at,
      };
      await repo.put('health_observation', obs);
      const obsRow = await conn.database.execute(
        'SELECT payload_json FROM health_observations WHERE id=?',
        [obs.id],
      );
      const obsRev = fingerprint(
        JSON.parse(String(obsRow.rows[0]!.payload_json)),
      );
      const liveHealthRef: EvidenceReference = {
        ...baseHealthReference,
        sourceRevision: obsRev,
        evidenceRevision: obsRev,
      };
      const mem = await seedReviewedMemorySource(conn.database);
      const storage = createConversationArtifactStorage(conn.database);
      await storage.createSession(
        boundarySessionId,
        await storage.currentGeneration(),
      );
      const id = `strict-gate-${kind}`;
      await storage.startRequest({
        id,
        sessionId: boundarySessionId,
        sessionVersion: 0,
        question: boundaryQuestion,
        createdAt: boundaryCreatedAt,
      });
      const { text, ranges } = buildPossibilityReportText();
      const context: Record<string, unknown> = { intent: 'possibilities' };
      const attempt = armPossibilityAttempt(context, boundaryQuestion)!;
      const sealed = forwardPossibilityCreation(
        { status: 'answer' as const, answer: text, citations: [liveHealthRef] },
        acceptPossibilityCreation(
          { answer: text },
          context,
          boundaryQuestion,
          text,
          ranges,
        ),
        attempt,
        true,
      );
      const ref =
        kind === 'memory'
          ? mem.reference
          : kind === 'web' || kind === 'literature'
            ? webReference
            : liveHealthRef;
      const sources = [
        {
          reference: liveHealthRef,
          records: [
            {
              kind: 'health_observation' as const,
              id: obs.id,
              revision: obsRev,
            },
          ],
        },
        ...(ref === liveHealthRef
          ? []
          : [
              {
                reference: ref,
                records:
                  ref.sourceKind === 'external_medical'
                    ? []
                    : [
                        {
                          kind: 'reviewed_memory' as const,
                          id: mem.id,
                          revision: mem.revision,
                        },
                      ],
              },
            ]),
      ];
      const citations = [ref];
      const receipt =
        kind === 'no-proof'
          ? undefined
          : storeOverviewPossibilityOriginal(
              storePossibilityOriginal(sealed, boundaryQuestion, true, true)!,
              sources,
              citations,
            );
      await storage.append(
        {
          id,
          sessionId: boundarySessionId,
          createdAt: boundaryCreatedAt,
          question: boundaryQuestion,
          answer: text,
          status: 'complete',
          entryIntent: 'possibilities',
          providerId: 'synthetic',
          modelId: 'synthetic',
          sources,
          citations,
          ...(receipt ? { possibilityOverviewOriginal: receipt } : {}),
        },
        new AbortController().signal,
      );
      const strictCandidates = await selectPossibilityCandidates(
        conn.database,
        { id: boundarySessionId, version: 0 },
        'strict',
      );
      expect(strictCandidates.some(row => row.id === id)).toBe(false);
      const bookmarked = await storage.bookmarkConversationPossibility({
        artifactId: id,
        createdAt: boundaryCreatedAt,
        lease: { id: boundarySessionId, version: 0 },
        current: () => true,
        confirmProtected: async () => true,
      });
      expect(bookmarked).toBe(false);
      await repo.put('health_observation', {
        ...obs,
        value: { kind: 'quantity', amount: 99, unit: 'count/min' },
      });
      const corrections = await conn.database.execute(
        'SELECT artifact_id FROM conversation_quantity_corrections WHERE artifact_id=?',
        [id],
      );
      expect(corrections.rows).toHaveLength(0);
    });
  },
);
