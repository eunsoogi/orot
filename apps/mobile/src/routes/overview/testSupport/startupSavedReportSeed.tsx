import { fireEvent, render, screen } from '@testing-library/react-native';
import { getGenericPassword, STORAGE_TYPE } from 'react-native-keychain';
import { createRecordRepository } from '@orot/storage';
import { healthContextFixture } from '../../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { completeCanonicalLocalStorageSetup } from '../../../storage/canonicalLocalStorageSetup';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './overviewPossibilityFixture';

export type StartupSeedMode =
  'possibility' | 'no session' | 'no conversation' | 'predecessor';

/** Seed one synthetic saved report through the stock generation path, then
 * point the archive's active model at the conversation that a cold launch
 * reads. 'no session' keeps only another model's conversation; 'no
 * conversation' never saves one, so the pointer table does not exist.
 * 'predecessor' saves a Possibility, then rolls over to another model whose
 * new empty conversation displays it through the predecessor edge.
 * Callers must mock react-native-keychain and conversationExecutionNative. */
export async function seedStartupSavedReport(
  mode: StartupSeedMode,
  signal: AbortSignal,
  /** Observe (or fail by returning a rejection) each base SQL statement. */
  onSql?: (sql: string) => Promise<never> | void,
  /** Optional file-backed SQLite and synthetic cited-period volume. */
  volume: {
    readonly databasePath?: string;
    readonly periodObservations?: number;
    readonly seedPeriod?: Parameters<typeof healthContextFixture>[4];
  } = {},
) {
  const possibility = mode === 'possibility' || mode === 'predecessor';
  const rollover = mode === 'predecessor';
  const f = await healthContextFixture(
    undefined,
    volume.databasePath,
    undefined,
    volume.periodObservations,
    volume.seedPeriod,
  );
  installProtection();
  const model = { providerId: 'sample', modelId: 'sample' };
  jest.mocked(getGenericPassword).mockResolvedValue({
    service: 'com.orot.mobile.provider-selection.v1',
    username: 'provider-selection',
    password: JSON.stringify(model),
    storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
  });
  const base = f.database;
  const {
    database,
    storage,
    newStore,
    Screen,
    continuous,
    onOpenCitation,
    sessionOptions,
  } = await openFixture({
    ...f,
    database: {
      ...base,
      execute: (sql: string, args?: never) =>
        onSql?.(sql) ?? base.execute(sql, args),
    } as typeof base,
  });
  const store = newStore();
  await completeCanonicalLocalStorageSetup(
    database,
    createRecordRepository(database),
    () => true,
  );
  if (possibility) {
    const { send } = stockSender(f);
    await store.attachExisting('selected', 0, now);
    const seed = await render(<Screen store={store} send={send} />);
    await fireEvent.press(screen.getByTestId('overview-create-possibility'));
    expect(await screen.findByText(answer.observations)).toBeVisible();
    await seed.unmount();
  }
  if (mode !== 'no conversation')
    await storage.continuousSession(
      mode === 'no session' ? { providerId: 'other', modelId: 'other' } : model,
      'synthetic-startup',
      now,
      signal,
    );
  if (rollover) {
    const next = { providerId: 'sample', modelId: 'next-model' };
    await storage.continuousSession(
      next,
      'synthetic-successor',
      '2026-10-06T00:00:00.000Z',
      signal,
    );
    jest.mocked(getGenericPassword).mockResolvedValue({
      service: 'com.orot.mobile.provider-selection.v1',
      username: 'provider-selection',
      password: JSON.stringify(next),
      storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
    });
  }
  return {
    database,
    storage,
    /** The stock At a Glance Possibility widget over this archive. */
    newStore,
    /** Session options over this archive, for a hosted App store. */
    sessionOptions,
    /** The provider selection the cold launch reads. */
    model: rollover ? { providerId: 'sample', modelId: 'next-model' } : model,
    continuous,
    Screen,
    /** The live widget's citation handler. */
    onOpenCitation,
    /** The evidence fixture. */
    fixture: f,
    close: () => {
      store.dispose();
      f.close();
    },
  };
}
