import '../../generatedReports/testSupport/mockReportReader';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { t } from '../../i18n';
import {
  firstWebPage,
  thirdWebPage,
  publicWebPageCases,
} from '../../externalMedicalEvidence/testSupport/publicWebPageFixtures';
import {
  openReport,
  reportNativeWitness,
} from '../testSupport/generatedReportPublicSourceFixture';

beforeEach(() => {
  AppState.currentState = 'active';
  jest.clearAllMocks();
  jest
    .mocked(conversationExecutionNative)
    .mockReturnValue(reportNativeWitness().adapter);
});
afterEach(() => jest.restoreAllMocks());

test.each(publicWebPageCases)(
  'Records reopens the exact retained public URLs: %s',
  async (_name, bad, expected) => {
    const { f, browser, resolve } = await openReport(false, [
      firstWebPage,
      bad,
      thirdWebPage,
    ]);
    try {
      expect(browser).not.toHaveBeenCalled();
      expect(resolve).not.toHaveBeenCalled();
      await fireEvent.press(
        screen.getByRole('button', {
          name: t('ragConversation.conversation.moreEvidence', {
            count: expected.length - 1,
          }),
        }),
      );
      const links = screen.getAllByRole('link');
      expect(links.map(link => link.props.accessibilityLabel)).toEqual(
        expected.map(page => page.title),
      );
      for (const page of expected) {
        await fireEvent.press(screen.getByRole('link', { name: page.title }));
        await waitFor(() => expect(browser).toHaveBeenLastCalledWith(page.url));
      }
      expect(browser.mock.calls).toEqual(expected.map(page => [page.url]));
    } finally {
      f.close();
    }
  },
);
