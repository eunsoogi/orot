import {
  appointment,
  candidate,
} from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import {
  externalReportTransport,
  externalReportVendors,
  expectProviderReportWriterMaximum,
  expectedDefaultReportWire,
  syntheticLongReport,
  syntheticReportAuthorization,
} from '../../../providers/testSupport/externalReportWriterTransport';
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';
import { generateConversationVisitQuestions } from '../conversationVisitQuestions';
import { generateDailyReportOpening } from '../dailyReportOpening';
import type {
  DailyReportRunInput,
  DailyReportServiceRequest,
} from '../dailyReportTypes';
import { startPreparedRagOpening } from '../preparedOpeningConsent';
import type { VisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';

afterEach(() => jest.restoreAllMocks());

describe.each(externalReportVendors)('%s ephemeral opening', vendor => {
  test.each(['daily', 'visit', 'possibility', 'ordinary'] as const)(
    '%s gets the correct independent authorization and wire for opening and review',
    async scenario => {
      const opening = '기록의 흐름을 살펴볼게요.';
      const isReport = scenario !== 'ordinary';
      const { provider, modelId, observations } = externalReportTransport(
        vendor,
        isReport
          ? [syntheticLongReport(opening), syntheticLongReport('ALLOW')]
          : [
              { text: opening, units: 16 },
              { text: 'ALLOW', units: 1 },
            ],
      );
      const selection = selectedTextProvider(provider, true, modelId);
      const { authorized, authorize } = syntheticReportAuthorization();
      const signal = new AbortController().signal;
      const onTaskStreamEvent = jest.fn();
      const consent = { authorize };
      if (scenario === 'daily') {
        await generateDailyReportOpening(
          {
            consent,
            deadlineContext: { stage: 'workflow', timedOut: false },
          } as unknown as DailyReportRunInput,
          {
            signal,
            observer: { onTaskStreamEvent },
          } as unknown as DailyReportServiceRequest,
          selection,
          false,
        );
      } else if (scenario === 'visit') {
        const outcome = await generateConversationVisitQuestions({
          ownerKey: 'synthetic:opening',
          appointmentId: appointment.id,
          request: '진료 질문을 준비해 주세요.',
          operations: {
            loadAppointment: async () => appointment,
            generate: async (
              input: Parameters<VisitQuestionRouteOperations['generate']>[0],
            ) => {
              expect(await input.beforeResearch?.()).toBe(true);
              return {
                status: 'ready',
                questions: [candidate],
                caveats: [],
                validateSource: async () => true,
              };
            },
          } as unknown as VisitQuestionRouteOperations,
          loadSaved: async () => ({
            status: 'ready',
            appointmentId: appointment.id,
            questions: [],
            caveats: [] as const,
            restorationNotice: '',
          }),
          resolveSelectedAi: async () => selection,
          confirmConsent: async () => true,
          consent,
          isCurrentOwner: () => true,
          signal,
          observer: { onTaskStreamEvent },
        });
        expect(outcome.status).toBe('ready');
      } else {
        const pending = startPreparedRagOpening(
          selection,
          '기록의 흐름을 살펴봐 주세요.',
          {
            inputOrigin: isReport ? 'shortcut' : 'composer',
            onTaskStreamEvent,
          },
          consent,
          signal,
          isReport
            ? {
                entryContext: {
                  entryKey: 'synthetic',
                  intent: 'possibilities',
                },
              }
            : {},
        );
        pending.ready();
        try {
          await pending.done;
        } finally {
          pending.dispose();
        }
      }
      expect(authorized).toHaveLength(2);
      expect(onTaskStreamEvent.mock.calls).toEqual([
        [
          expect.objectContaining({
            type: 'initial_response',
            text: opening,
          }),
        ],
      ]);
      if (isReport) {
        expect(observations).toEqual(
          Array(2).fill(expectedDefaultReportWire(vendor)),
        );
        for (const approval of authorized)
          expectProviderReportWriterMaximum(vendor, approval);
      } else {
        expect(observations).toEqual([
          { max: 128, limited: false },
          { max: 64, limited: false },
        ]);
        expect(authorized.map(approval => approval.payload)).toEqual([
          expect.objectContaining({ maxOutputTokens: 128 }),
          expect.objectContaining({ maxOutputTokens: 64 }),
        ]);
      }
    },
  );
});
