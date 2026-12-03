import '../src/agent/polyfills';
import { IOS_LIBRARY_PATH } from '@op-engineering/op-sqlite';
import { useEffect, useState } from 'react';
import { AppRegistry, NativeModules, Platform, Text } from 'react-native';
import { name as appName } from '../app.json';
import { appearanceStore } from '../src/assistantAppearance/appearanceStore';
import { getDatabaseFileState } from '../src/backup/nativeBackupMigration';
import { providerSelectionStore } from '../src/providers/selection/keychainSelectionStore';
import { openLocalConversationArchiveDatabase } from '../src/storage/secureConversationArchiveDatabase';
import {
  getCipherVersion,
  hasDatabaseKey,
} from '../src/storage/secureDatabase';
import {
  populatedOverviewModel,
  seedPopulatedOverview,
} from './populatedOverviewSeed';

const manager = NativeModules.SettingsManager;
const settings = manager?.settings ?? manager?.getConstants?.().settings;
const control = NativeModules.OrotTestControl;
const enabled =
  Platform.OS === 'ios' &&
  settings?.OROT_TEST_POPULATED_OVERVIEW_UPGRADE === 'seed' &&
  typeof control?.recordObservation === 'function';

function localDay(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

async function nativeWorkout(now: Date) {
  const id = settings?.OROT_TEST_OVERVIEW_WORKOUT_ID;
  const startDate = settings?.OROT_TEST_OVERVIEW_WORKOUT_START;
  const endDate = settings?.OROT_TEST_OVERVIEW_WORKOUT_END;
  const sourceIdentifier = settings?.OROT_TEST_OVERVIEW_WORKOUT_SOURCE;
  if (
    [id, startDate, endDate, sourceIdentifier].every(
      value => value === undefined,
    )
  )
    return undefined;
  if (
    typeof id !== 'string' ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ||
    typeof startDate !== 'string' ||
    typeof endDate !== 'string' ||
    typeof sourceIdentifier !== 'string' ||
    !sourceIdentifier.trim() ||
    !(
      Date.parse(startDate) < Date.parse(endDate) &&
      Date.parse(endDate) <= now.getTime()
    )
  )
    throw new Error('Incomplete native workout fixture.');
  const result =
    await NativeModules.HealthKitModule?.queryWorkoutHeartRate?.(id);
  if (result?.status !== 'available')
    throw new Error('Native associated workout heart rate is unavailable.');
  return { id, sourceIdentifier, startDate, endDate };
}

/** Only the isolated older seed product may open a new keyed fixture database. */
async function seed() {
  if (
    (await getDatabaseFileState('orot-secure.db', IOS_LIBRARY_PATH)) !==
      'missing' ||
    (await hasDatabaseKey()) ||
    (await providerSelectionStore.load())
  )
    throw new Error('The seed requires a fresh test installation.');
  const now = new Date();
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const workout = await nativeWorkout(now);
  const database = await openLocalConversationArchiveDatabase();
  const schema = await database.execute('PRAGMA user_version');
  if (!(await getCipherVersion()) || schema.rows[0]?.user_version !== 20)
    throw new Error('Seed requires an encrypted version 20 database.');
  await seedPopulatedOverview(database, now, localDay(now), timeZone, workout);
  await providerSelectionStore.save(populatedOverviewModel);
  await appearanceStore.save({ avatar: 'neutral', name: null });
  return workout ? 'ready-with-native-workout' : 'ready-storage-only';
}

function SeedEntry() {
  const [state, setState] = useState('preparing');
  useEffect(() => {
    seed().then(
      result => {
        control.recordObservation({
          event: 'populated-overview-upgrade-seed',
          result,
          schema: 20,
        });
        setState(result);
      },
      () => {
        control.recordObservation({
          event: 'populated-overview-upgrade-seed',
          result: 'failed',
        });
        setState('failed');
      },
    );
  }, []);
  return <Text testID="populated-overview-upgrade-seed-state">{state}</Text>;
}

AppRegistry.registerComponent(appName, () =>
  enabled ? SeedEntry : () => <Text>Overview upgrade seed disabled</Text>,
);
