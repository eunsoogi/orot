import { installConsentFingerprint } from '../../../test-support/consentFingerprint';
import { inferenceConsentReceipts } from '../../storage/inferenceConsentStorage';
import { memoryReceipts } from './mealMenuRecognitionTestSupport';

/** Import for a settings suite that opens no database: production meal photo consents
 * over receipts that live in memory for one test. */
let restore: (() => void)[] = [];
beforeEach(() => {
  const receipts = memoryReceipts();
  const spies = (['has', 'save', 'clear'] as const).map(name =>
    jest
      .spyOn(inferenceConsentReceipts, name)
      .mockImplementation(receipts[name] as never),
  );
  restore = [
    installConsentFingerprint(),
    ...spies.map(spy => () => spy.mockRestore()),
  ];
});
afterEach(() => {
  for (const undo of restore) undo();
});
