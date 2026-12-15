import {
  decoded,
  firstJPEG,
  openPhotoAnalysis,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import { createRecordRepository } from '@orot/storage';
import { createDailyReportService } from '../dailyReportService';
import { dailyReportPresentation } from '../conversationDailyReportText';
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
test.each(['mixed', 'photo', 'meal', 'empty', 'denied'] as const)(
  'daily report with a progress observer and %s evidence',
  async kind => {
    const f = await openPhotoAnalysis({ textReply: '{"indexes":[0]}' });
    try {
      const image = kind === 'mixed' || kind === 'photo';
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
        consent: { authorize: async () => 'authorized' },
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
      const overview = dailyReportPresentation({ ...saved, status: 'saved' });
      expect(f.photo.ordinaryStart).toHaveBeenCalledTimes(1);
      expect(f.photo.startPhotoResponse).toHaveBeenCalledTimes(image ? 1 : 0);
      expect(f.read).toHaveBeenCalledTimes(image ? 1 : 0);
      for (const body of [
        wire,
        JSON.stringify(saved),
        JSON.stringify(overview),
      ]) {
        expect(body.includes('손등의 붉은 부위')).toBe(image);
        expect(body.includes('김치찌개')).toBe(meal);
        expect(body).not.toContain(firstJPEG.slice(0, 40));
        expect(body).not.toContain('synthetic private');
      }
    } finally {
      f.close();
    }
  },
);
