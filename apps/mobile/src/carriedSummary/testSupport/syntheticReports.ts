import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { bindRecordingToVisit, loadCurrentRecapInput } from '@orot/storage';
import { createAutomaticRecapSyntheticProvider } from '../../../e2e/transcription/automaticRecapSyntheticProvider';
import type { setupAutomatic } from '../../../../../packages/storage/__tests__/visitQuestionAutomaticSupport';
import { createDailyReportService } from '../../aiFeatures/integration/dailyReportService';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import {
  reportObservation,
  reportProvider,
} from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { selectedTextProvider } from '../../providers/testSupport/selectedTextProvider';
import { publishCarriedSummary } from '../../storage/carriedSummaryStore';
import type { ConversationArtifact } from '../../storage/conversationArtifactTypes';
import { savedHealthPattern } from '../../storage/testSupport/savedHealthPatternFixture';
import { createAutomaticRecapService } from '../../transcription/automaticRecapService';

/** Conversation times, in order, on the day of the synthetic Daily Summary. */
export const later = (minute: number) =>
  new Date(Date.UTC(2035, 0, 1, 10, minute)).toISOString();

/** One report of every kind, each saved the way the app saves it. */
export function syntheticReports(
  f: Pick<
    Awaited<ReturnType<typeof setupAutomatic>>,
    'database' | 'records' | 'result'
  > & {
    readonly consent: ExecutionConsentPort;
    turn(
      id: string,
      createdAt: string,
      fields?: Partial<ConversationArtifact>,
    ): Promise<void>;
  },
) {
  const reports = {
    /** The production Daily Summary run on the synthetic record. */
    async daily(
      runId = 'daily-1',
      expectedRunId?: string,
      scope: Parameters<
        ReturnType<typeof createDailyReportService>
      >[0]['scope'] = {},
    ) {
      const model = reportProvider();
      const generate = jest.spyOn(model, 'generate');
      const result = await createDailyReportService({
        database: f.database,
        now: () => '2035-01-01T12:00:00Z',
        createRunId: () => runId,
        resolveSelected: async () => selectedTextProvider(model),
        consent: f.consent,
      })({
        timeZone: 'UTC',
        scope,
        mode: expectedRunId
          ? { kind: 'revise', expectedRunId }
          : { kind: 'reuse_or_generate' },
        signal: new AbortController().signal,
      });
      if (result.status !== 'completed' && result.status !== 'reused')
        throw new Error(`Daily Summary ${JSON.stringify(result)}`);
      return { result, reportRequests: generate.mock.calls.length };
    },
    async source() {
      const revision = fingerprint(
        await f.records.get('health_observation', reportObservation.id),
      );
      return {
        reference: {
          sourceKind: 'personal_record' as const,
          sourceId: reportObservation.id,
          evidenceId: reportObservation.id,
          sourceRevision: revision,
          evidenceRevision: revision,
          reviewState: 'unreviewed' as const,
          locator: null,
          effectiveTime: null,
        },
        records: [
          {
            kind: 'health_observation' as const,
            id: reportObservation.id,
            revision,
          },
        ],
      };
    },
    async possibility(id = 'possibility', createdAt = later(10)) {
      const source = await reports.source();
      await f.turn(id, createdAt, {
        answer: '첫 가능성 설명입니다.\n둘째 가능성 설명입니다.',
        entryIntent: 'possibilities',
        sources: [source],
        citations: [source.reference],
      });
    },
    async pattern(id = 'pattern', createdAt = later(10)) {
      const source = await reports.source();
      await f.turn(id, createdAt, {
        answer: '체중이 높은 날 혈압 평균이 더 높게 기록됐어요.',
        healthPattern: savedHealthPattern,
        sources: [source],
        citations: [source.reference],
      });
    },
    async visitQuestions(
      id = 'visit-questions',
      createdAt = later(10),
      citesRecord = false,
    ) {
      const appointmentId = f.result.appointmentId;
      const appointment = (await f.records.get('appointment', appointmentId))!;
      await f.records.put('appointment', {
        ...appointment,
        calendarEventIdentifier: 'synthetic-event',
        calendarEventSnapshot: {
          title: '가상 정기 진료',
          timeZoneIdentifier: 'UTC',
          isAllDay: false,
          occurrenceDate: null,
          isDetached: false,
          recurrenceRules: [],
        },
      });
      const revision = fingerprint(
        await f.records.get('appointment', appointmentId),
      );
      const reference = {
        ...(await reports.source()).reference,
        sourceId: appointmentId,
        evidenceId: appointmentId,
        sourceRevision: revision,
        evidenceRevision: revision,
      };
      const record = citesRecord ? [await reports.source()] : [];
      await f.turn(id, createdAt, {
        sources: [
          {
            reference,
            records: [{ kind: 'appointment', id: appointmentId, revision }],
          },
          ...record,
        ],
        citations: [reference, ...record.map(source => source.reference)],
        visitQuestions: {
          appointmentId,
          source: reference,
          candidates: [
            {
              identity: { id: 'candidate' },
              questionText: '두통이 언제 심해지나요?',
              rationale: '기록에 시간이 없어요.',
              priority: 'important',
              citations: [],
            },
          ],
        },
      });
    },
    async recap() {
      const source = f.result.recordingSourceId;
      await bindRecordingToVisit(f.database, source, f.result.appointmentId);
      const input = (await loadCurrentRecapInput(f.database, source))!;
      const scripted = createAutomaticRecapSyntheticProvider(input);
      const saved = await createAutomaticRecapService(
        f.database,
        f.consent,
        async () => selectedTextProvider(scripted.provider),
      )(source, input.segments, new AbortController().signal);
      if (saved.status !== 'saved') throw new Error(`Recap ${saved.status}`);
    },
    /** A summary that exists before the report under test, from one turn. */
    async earlierSummary(text = '앞선 요약 문장입니다.') {
      await f.turn('turn-old', later(1));
      const published = await publishCarriedSummary(f.database, {
        claims: [text],
        cutoff: { createdAt: later(1), id: 'turn-old' },
        sources: [
          { kind: 'turn', id: 'turn-old', revision: '', sessionId: 'session' },
        ],
        settled: [],
        createdAt: later(1),
      });
      if (!published) throw new Error('The earlier summary was not stored.');
    },
  };
  return reports;
}
