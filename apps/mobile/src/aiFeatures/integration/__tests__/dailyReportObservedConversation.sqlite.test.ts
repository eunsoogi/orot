import { dailyTestConsent } from '../testSupport/dailyTestConsent';
import {
  decoded,
  firstJPEG,
  openPhotoAnalysis,
  photoReplyProse,
  wrappedPhotoReply,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import { createRecordRepository } from '@orot/storage';
import { createDailyReportService } from '../dailyReportService';
import {
  conversationDailyReportText,
  dailyReportPresentation,
} from '../conversationDailyReportText';
import {
  calendarTestObservation,
  calendarTestRequest,
} from '../testSupport/dailyReportCalendarTestFixture';
import {
  addMeal,
  sentImages,
} from '../testSupport/visitConversationEvidenceFixture';

// Run a single selection through the real Daily workflow and both synthetic
// transports. Opening a saved day must not perform either request again.
test.each([
  'mixed',
  'photo',
  'meal',
  'empty',
  'denied',
  'photo-described',
  'photo-fenced',
] as const)(
  'daily report with a progress observer and %s evidence',
  async kind => {
    const f = await openPhotoAnalysis({
      textReply: '{"type":"result","value":{"indexes":[0]}}',
      ...(kind === 'photo-described' || kind === 'photo-fenced'
        ? {
            reply: () =>
              wrappedPhotoReply(
                '["손등의 붉은 부위"]',
                kind === 'photo-described' ? 'described' : 'fenced',
              ),
          }
        : {}),
    });
    try {
      const image = kind === 'mixed' || kind.startsWith('photo');
      const meal = kind === 'mixed' || kind === 'meal';
      const at = '2035-01-01T02:00:00.000Z';
      if (kind === 'mixed')
        await createRecordRepository(f.archive).put(
          'health_observation',
          calendarTestObservation,
        );
      await f.approve(kind === 'denied' ? 'text' : 'analysis', meal);
      if (meal) await addMeal(f, 'lunch', 'a', at);
      if (image || kind === 'denied') await f.add('1', [firstJPEG], 1, at);
      const service = createDailyReportService({
        database: f.archive,
        now: () => '2035-01-01T12:00:00.000Z',
        createRunId: () => 'daily-observed',
        resolveSelected: async () => f.selected,
        consent: dailyTestConsent(),
      });
      const request = () => ({
        ...calendarTestRequest(),
        observer: { onExecutionState: jest.fn(), onProviderReceipt: jest.fn() },
      });
      const result = await service(request());
      if (kind === 'empty' || kind === 'denied') {
        expect(result).toEqual({
          status: 'failed',
          code: 'source_unavailable',
        });
        expect(f.read).not.toHaveBeenCalled();
        expect(f.photo.ordinaryStart).not.toHaveBeenCalled();
        expect(f.photo.startPhotoResponse).not.toHaveBeenCalled();
        return;
      }
      expect(result.status === 'failed' ? result.code : result.status).toBe(
        'completed',
      );
      expect(sentImages(f)).toEqual(image ? [[decoded(firstJPEG)]] : []);
      const wire = JSON.stringify(f.photo.ordinaryStart.mock.calls[0]?.[2]);
      await f.settings.authority.revoke();
      const saved = await service(request());
      expect(saved.status).toBe('reused');
      if (saved.status !== 'reused') return;
      const original = { ...saved, status: 'saved' as const };
      const overview = dailyReportPresentation(original);
      const chat = conversationDailyReportText(original);
      expect(f.photo.ordinaryStart).toHaveBeenCalledTimes(1);
      expect(f.photo.startPhotoResponse).toHaveBeenCalledTimes(image ? 1 : 0);
      expect(f.read).toHaveBeenCalledTimes(image ? 1 : 0);
      const body = JSON.stringify(overview);
      for (const text of [wire, JSON.stringify(saved), body, chat]) {
        expect(text.includes('손등의 붉은 부위')).toBe(image);
        expect(text).not.toContain(firstJPEG.slice(0, 40));
        expect(text).not.toContain('synthetic private');
        expect(text).not.toContain(photoReplyProse);
      }
      expect(wire.includes('김치찌개')).toBe(meal);
      const source = saved.report.observations.find(claim =>
        claim.sourceReferences.some(ref => ref.source === 'meal'),
      );
      if (meal) {
        expect(source?.text).toContain('김치찌개');
        expect(
          saved.report.supportedContext.find(claim =>
            claim.text.includes('300 kcal'),
          )?.sourceReferences,
        ).toEqual(source?.sourceReferences);
      } else expect(source).toBeUndefined();
      expect(body.includes('300 kcal')).toBe(meal);
      expect(body).not.toContain('김치찌개');
      for (const payload of [wire, chat])
        expect(payload).not.toContain('300 kcal');
      expect(chat).not.toContain('김치찌개');
    } finally {
      f.close();
    }
  },
);
