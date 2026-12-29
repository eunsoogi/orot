// First: it replaces native modules before anything loads them.
import { continuesAfterUnreadRecord } from '../testSupport/unreadRecordSuite';
import {
  addWeight,
  importRestingHeartRate,
} from '../testSupport/healthLookupRecords';

// The lookup reads one kind of heart rate. The added record is another number.
continuesAfterUnreadRecord({
  lookup: { topic: 'measurements', heartRate: 'resting_heart_rate' },
  found: importRestingHeartRate('first', 11, 60),
  added: addWeight('weight'),
});
