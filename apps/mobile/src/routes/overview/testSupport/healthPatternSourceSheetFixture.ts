import { fireEvent, screen } from '@testing-library/react-native';
import { revealSourceDetailHeader } from '../../../aiFeatures/integration/testSupport/expectLockedPress';
import * as sourcePresentation from '../../../ragConversation/publicSourcePresentation';

export const patternSourceSheetId = 'conversation-personal-source-sheet';

/** The pending source lease and the mounted detail reader own separate real
 * presentation receipts. Observe their callbacks without replacing the production
 * fallback or SQLite read, so neither stage silently substitutes for the other. */
export function observePatternSourceSheet() {
  const receipts: jest.Mock[] = [];
  const original = sourcePresentation.waitForSourcePresentation;
  const observe = jest
    .spyOn(sourcePresentation, 'waitForSourcePresentation')
    .mockImplementation((signal, fallback) => {
      const actual = original(signal, fallback);
      const shown = jest.fn(actual.shown);
      receipts.push(shown);
      return { ...actual, shown };
    });
  return {
    async open(index: number) {
      const from = receipts.length;
      await fireEvent.press(
        screen.getByTestId(`health-pattern-source-${index}`),
      );
      expect(await screen.findByTestId(patternSourceSheetId)).toBeVisible();
      // The first stage may already have been admitted by its actual fallback.
      if (!screen.queryByTestId('ai-feature-source-content-start'))
        await fireEvent(
          screen.getByTestId('ai-feature-source-detail'),
          'layout',
          {
            nativeEvent: { layout: { x: 0, y: 0, width: 280, height: 18 } },
          },
        );
      await screen.findByTestId('ai-feature-source-content-start');
      expect(receipts).toHaveLength(from + 2);
      const readReceipt = receipts[from + 1]!;
      expect(readReceipt).not.toHaveBeenCalled();
      expect(await revealSourceDetailHeader()).toBe(true);
      expect(readReceipt).toHaveBeenCalledTimes(1);
    },
    restore: () => observe.mockRestore(),
  };
}
