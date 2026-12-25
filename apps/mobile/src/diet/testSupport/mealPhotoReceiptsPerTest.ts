import { fireEvent, screen } from '@testing-library/react-native';
import { installConsentFingerprint } from '../../../test-support/consentFingerprint';
import { inferenceConsentReceipts } from '../../storage/inferenceConsentStorage';
import { mealMenuAutoAnalysisStore } from '../mealMenuAutoAnalysisSetting';
import { memoryReceipts } from './mealMenuRecognitionTestSupport';

/** Import for a settings suite that opens no database: production meal photo consents
 * over receipts that live in memory for one test, and a registration switch that the
 * person never set. */
let restore: (() => void)[] = [];
beforeEach(() => {
  const receipts = memoryReceipts();
  const spies = (['has', 'save', 'clear'] as const).map(name =>
    jest
      .spyOn(inferenceConsentReceipts, name)
      .mockImplementation(receipts[name] as never),
  );
  const setting = jest
    .spyOn(mealMenuAutoAnalysisStore, 'read')
    .mockResolvedValue({ state: 'unset' });
  restore = [
    () => setting.mockRestore(),
    installConsentFingerprint(),
    ...spies.map(spy => () => spy.mockRestore()),
  ];
});
afterEach(() => {
  for (const undo of restore) undo();
});

/** Presses the button that agrees to the meal photo consent on screen. */
export async function allowMealPhotos() {
  await fireEvent.press(
    await screen.findByTestId('inference-disclosure-allow'),
  );
}
