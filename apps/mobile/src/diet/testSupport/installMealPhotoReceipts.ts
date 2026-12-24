import { installConsentFingerprint } from '../../../test-support/consentFingerprint';
import { inferenceConsentReceipts } from '../../storage/inferenceConsentStorage';
import { memoryReceipts } from './mealMenuRecognitionTestSupport';

/** Production meal photo consents over in-memory receipts, for a settings suite that
 * opens no database. The returned function puts the real stores back. */
export function installMealPhotoReceipts() {
  const receipts = memoryReceipts();
  const spies = (['has', 'save', 'clear'] as const).map(name =>
    jest
      .spyOn(inferenceConsentReceipts, name)
      .mockImplementation(receipts[name] as never),
  );
  const removeFingerprint = installConsentFingerprint();
  return () => {
    removeFingerprint();
    for (const spy of spies) spy.mockRestore();
  };
}
