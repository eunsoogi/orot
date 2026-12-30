import { render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { PrivacyNoticeDocument } from '../PrivacyNoticeDocument';
import { overseasTransferNotice, privacyPolicyNotice } from '../privacyNotices';

// A height that is short by 0.0002 pt leaves out the last line of a paragraph on iOS.
test.each([privacyPolicyNotice, overseasTransferNotice])(
  'every paragraph of $title has room for its last line, within one pixel',
  async document => {
    await render(<PrivacyNoticeDocument document={document} />);
    for (const { paragraphs = [] } of document.sections)
      for (const paragraph of paragraphs) {
        const { paddingBottom } = StyleSheet.flatten(
          screen.getByText(paragraph).props.style,
        );
        expect(paddingBottom).toBeGreaterThan(StyleSheet.hairlineWidth / 2);
        expect(paddingBottom).toBeLessThan(StyleSheet.hairlineWidth);
      }
  },
);
