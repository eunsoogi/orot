import '../testSupport/mockDirectPhotoPorts';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { apiKeyMediaFixture } from '../../providers/apiKey/testSupport/apiKeyMediaFixture';
import { conversationDirectPhotoPorts as ports } from '../conversationDirectPhotoPorts';
import {
  directPhotoComposerFixture,
  onPickOCR,
  onSendText,
} from '../testSupport/directPhotoComposerFixture';

const sizeMessage = t('ragConversation.possibilityContextLimit');

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(ports.hasPicker).mockReturnValue(true);
});

test.each([
  ['request_too_large', true],
  ['invalid_request_error', false],
] as const)(
  'shows the actual selected Claude photo refusal only when its machine type proves size: %s',
  async (type, contextLimited) => {
    const f = await directPhotoComposerFixture();
    try {
      const remote = apiKeyMediaFixture('anthropic-api', {
        status: 413,
        json: { error: { type, message: 'Synthetic private detail' } },
      });
      const authorization = await ports.authorization();
      if (!authorization)
        throw new Error('Missing synthetic authorization fixture.');
      jest.mocked(ports.authorization).mockResolvedValue({
        ...authorization,
        selected: remote.input.selected,
      });
      await render(f.view);
      await fireEvent.press(screen.getByRole('button', { name: '사진 첨부' }));
      expect(screen.getByTestId('conversation-photo-preview')).toBeTruthy();
      await fireEvent.press(screen.getByTestId('rag-conversation-send'));
      const generic = t('ragConversation.photo.imageUnavailable');
      expect(
        await screen.findByText(contextLimited ? sizeMessage : generic),
      ).toBeTruthy();
      expect(
        screen.queryByText(contextLimited ? generic : sizeMessage),
      ).toBeNull();
      expect(screen.queryByText('Synthetic private detail')).toBeNull();
      expect(screen.queryByText('합성 이미지 설명')).toBeNull();
      expect(remote.http.requests).toHaveLength(1);
      expect(f.start).not.toHaveBeenCalled();
      expect(f.ordinary).not.toHaveBeenCalled();
      expect(onPickOCR).not.toHaveBeenCalled();
      expect(onSendText).not.toHaveBeenCalled();
      expect((await f.storage.listTimeline('selected', 0)).items).toEqual([]);
    } finally {
      f.close();
    }
  },
);
