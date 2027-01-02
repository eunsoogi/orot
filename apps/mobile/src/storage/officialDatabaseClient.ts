import { TurboModuleRegistry } from 'react-native';
import {
  officialDatabaseFacade,
  type NativeSqlCipherFacade,
  type OfficialDatabase,
} from './officialDatabaseFacade';

export type DB = OfficialDatabase;
export interface OpenDatabaseOptions {
  name: string;
  location?: string;
  encryptionKey?: string;
  readOnly?: boolean;
  failOnCreate?: boolean;
}
interface NativeCanonicalOffer {
  raw: NativeSqlCipherFacade;
  isCurrent(): boolean;
  publish(): boolean;
  releaseAfterClose(): boolean;
}
interface OfficialStorageDriver {
  libraryPath: string;
  open(options: OpenDatabaseOptions): NativeSqlCipherFacade;
}
type NativeRuntime = typeof globalThis & {
  __orotOfficialStorage?: OfficialStorageDriver;
  __orotOpenReadyDatabase?: () => Promise<NativeCanonicalOffer | null>;
  __orotOpenPendingDatabase?: () => Promise<NativeCanonicalOffer | null>;
};
const runtime = globalThis as NativeRuntime;

function driver(): OfficialStorageDriver {
  // This is the same public RN native binding installation used by the
  // existing native fixtures; no separately loaded third-party SQLite proxy.
  TurboModuleRegistry.getEnforcing('OrotOfficialStorage');
  const installed = runtime.__orotOfficialStorage;
  if (!installed)
    throw new Error('The native SQLCipher storage is unavailable.');
  return installed;
}

export function databaseLibraryPath(): string {
  return driver().libraryPath;
}

export function isSQLCipher(): boolean {
  // The sole native storage product is linked to Zetetic's official SQLCipher.
  // Actual SQLCipher availability is still verified by the native module lookup
  // and existing PRAGMA cipher_version on an open connection.
  return Boolean(driver());
}

export function open(options: OpenDatabaseOptions): DB {
  return officialDatabaseFacade(driver().open(options));
}

export async function openAppCanonicalDatabase(mode?: 'first-install') {
  driver();
  const factory =
    mode === 'first-install'
      ? runtime.__orotOpenPendingDatabase
      : runtime.__orotOpenReadyDatabase;
  if (!factory)
    throw new Error('The native canonical database factory is unavailable.');
  const offer = await factory();
  return offer
    ? {
        connection: officialDatabaseFacade(offer.raw),
        isCurrent: offer.isCurrent,
        publish: offer.publish,
        releaseAfterClose: offer.releaseAfterClose,
      }
    : undefined;
}
