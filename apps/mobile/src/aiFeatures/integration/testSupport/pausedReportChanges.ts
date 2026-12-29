import { createRecordRepository } from '@orot/storage';
import type { SettingsConsentPermission } from '../../../agent/execution/settingsConsentGrant';
import { providerSelectionStore } from '../../../providers/selection/keychainSelectionStore';
import * as checkpoints from '../../../storage/dailyReportPreDispatchCheckpoint';
import * as refreshes from '../dailyReportSnapshotRefresh';
import { reportObservation } from './dailyReportFailureStageFixtures';
import type { PausedReport, PausedReportDay } from './pausedReportDay';

export type PausedReportChange = (
  day: PausedReportDay,
  report: PausedReport,
) => unknown;

const records = (day: PausedReportDay) => createRecordRepository(day.database);
const settings = (day: PausedReportDay) => day.photos.settings;

/** Rewrites only the stored grant, without the Settings save around it. */
async function rewriteGrant(
  day: PausedReportDay,
  permissions: (
    saved: readonly SettingsConsentPermission[],
  ) => readonly SettingsConsentPermission[],
) {
  const store = settings(day).reloaded;
  const grant = (await store.read('conversation', 'model'))!;
  const token = `${permissions.name}${'g'.repeat(32)}`.slice(0, 32);
  await store.stage('conversation', token, {
    ...grant,
    permissions: [...permissions(grant.permissions)],
  });
  await store.activate('conversation', token, () => true);
  return grant.permissions;
}
const olderDailyRows = (saved: readonly SettingsConsentPermission[]) =>
  saved.filter(
    row => row.purpose !== 'daily_report' || row.policyVersion.endsWith('-v2'),
  );
const withoutPhotos = (saved: readonly SettingsConsentPermission[]) =>
  saved.filter(row => row.purpose !== 'daily_report_image');
const onlyDailySummary = (saved: readonly SettingsConsentPermission[]) =>
  saved.filter(row => row.purpose.startsWith('daily_report'));
const withoutMeals = (saved: readonly SettingsConsentPermission[]) =>
  saved.filter(row => !row.dataCategories.includes('meal_records'));

/** Saves the older consent first and returns the change that widens it again. */
export async function pauseUnderOlderConsent(day: PausedReportDay) {
  const full = await rewriteGrant(day, olderDailyRows);
  return () => rewriteGrant(day, () => full);
}

export const anotherModel: PausedReportChange = day =>
  providerSelectionStore.save({
    ...day.photos.selected.selection,
    modelId: 'another-model',
  });
export const sameModelSaved: PausedReportChange = day =>
  providerSelectionStore.save(day.photos.selected.selection);
export const anotherAccount: PausedReportChange = day =>
  settings(day).credential.begin()();

export const consentChanges: Record<string, PausedReportChange> = {
  withdrawn: day => settings(day).authority.revoke(),
  suspended: day => settings(day).authority.suspend(),
  'reduced in the stored grant': day => rewriteGrant(day, olderDailyRows),
  'saved again in Settings': day => day.photos.approve('analysis', true),
  'reduced in Settings': day => day.photos.approve('text', false),
  'given for another credential': day => settings(day).setEpoch('epoch-two'),
};
export const mealConsentRemoved: PausedReportChange = day =>
  rewriteGrant(day, withoutMeals);

export const photoConsentRemoved: PausedReportChange = day =>
  rewriteGrant(day, withoutPhotos);
/** Removes the rows of every feature but the Daily Summary. */
export const otherFeatureConsentRemoved: PausedReportChange = day =>
  rewriteGrant(day, onlyDailySummary);

export const anotherDay: PausedReportChange = day => {
  day.today = false;
};
export const recordDeleted: PausedReportChange = day =>
  records(day).delete('health_observation', reportObservation.id);
export const recordChanges: Record<string, PausedReportChange> = {
  deleted: recordDeleted,
  edited: day =>
    records(day).put('health_observation', {
      ...reportObservation,
      ingestedAt: '2035-01-01T11:00:00Z',
      value: { kind: 'quantity', amount: 95, unit: 'count/min' },
    }),
  added: day =>
    records(day).put('health_observation', {
      ...reportObservation,
      id: 'synthetic-added',
      effectiveAt: '2035-01-01T02:00:00Z',
    }),
};
export const mealRenamed: PausedReportChange = day =>
  day.database.execute(
    "UPDATE meal_entries SET payload_json = json_set(payload_json, '$.menuItems[0].name', '바뀐 음식') WHERE id = 'synthetic-lunch'",
  );
export const supplementChanges: Record<string, PausedReportChange> = {
  'photo deleted': day => day.photos.remove('1'),
  'photo conversation hidden': day => day.photos.store.hideSession('owned', 0),
  'meal renamed': mealRenamed,
  'meal deleted': day =>
    day.database.execute(
      "DELETE FROM meal_entries WHERE id = 'synthetic-lunch'",
    ),
};

/** The records cannot be read while the refusal is decided. */
export const recordReadFails: PausedReportChange = () => {
  jest
    .spyOn(refreshes, 'createDailyReportSnapshotRefresh')
    .mockImplementation(() => {
      throw new Error('Synthetic read failure.');
    });
};
/** Ends an injected read failure and keeps the synthetic model in place. */
export function recordsReadAgain() {
  const refresh = refreshes.createDailyReportSnapshotRefresh;
  if (jest.isMockFunction(refresh)) refresh.mockRestore();
}
export const appInactive: PausedReportChange = (_day, report) =>
  report.phase('inactive');
/** The conversation has not been told about this lock. */
export const lockSeenByPauseOnly: PausedReportChange = day =>
  day.photos.state.loseProtection();

/** Set before the pause: its change runs between the one-use claim and the
 * dispatch mark. */
export function watchClaim() {
  const claim: { change?: () => unknown } = {};
  const create = checkpoints.createDailyReportWarmCheckpoint;
  jest
    .spyOn(checkpoints, 'createDailyReportWarmCheckpoint')
    .mockImplementation((...args) => {
      const checkpoint = create(...args);
      return {
        ...checkpoint,
        async claim(current) {
          const claimed = await checkpoint.claim(current);
          await claim.change?.();
          return claimed;
        },
      };
    });
  return claim;
}
