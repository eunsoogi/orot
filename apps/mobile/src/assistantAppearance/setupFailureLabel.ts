import {
  errorKindLabel,
  sqliteFailureLabel,
} from '../storage/storageFailureDetail';
import { appearanceFailureCode } from './appearanceLoadDiagnostics';

/** The terminal label of a synthetic probe whose setup failed. Only fixed labels leave this function.
 * Messages can hold record text, keys or paths, so the storage open reuses the closed code list and
 * other steps keep the error kind. XCTest matches the `failed` prefix and prints the whole label.
 */
export function setupFailureLabel(stage: string, error: unknown) {
  const category =
    stage === 'storage-open'
      ? appearanceFailureCode(error, false)
      : [sqliteFailureLabel(error) ?? '-', errorKindLabel(error)].join('/');
  return `failed; stage=${stage}; category=${category}`;
}
