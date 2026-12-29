// First: it replaces native modules before anything loads them.
import { continuesAfterUnreadRecord } from '../testSupport/unreadRecordSuite';
import {
  addWeight,
  importRestingHeartRate,
} from '../testSupport/healthLookupRecords';

// The general report leaves out the resting heart rate that Apple Health
// calculates, so an import of one does not change what the lookup read.
continuesAfterUnreadRecord({
  lookup: { topic: 'measurements' },
  found: addWeight('weight'),
  added: importRestingHeartRate('first', 11, 60),
});
