import { createDailyReportIdentity } from '@orot/domain';
import { currentDailyReportContextRequest } from '../../healthEvidence/healthContext/dailyReportWindow';
import { deviceTimeZone } from '../../i18n/civilTime';

/** Displays an exact saved day; only the explicit action may invoke generation. */
export function todayIdentity() {
  const zone = deviceTimeZone();
  const request = currentDailyReportContextRequest(
    new Date().toISOString(),
    zone,
  );
  return request.status === 'ready'
    ? createDailyReportIdentity(
        request.request.localDate,
        request.request.timeZone,
      )
    : null;
}
