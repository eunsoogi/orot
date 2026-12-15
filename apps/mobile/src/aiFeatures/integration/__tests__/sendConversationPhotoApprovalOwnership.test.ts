import { createConversationPhotoImageSend } from '../sendConversationPhotoImage';
import { setupPhotoSend } from '../testSupport/directPhotoSendFixture';

afterEach(() => jest.restoreAllMocks());

// The reviewed owner must still be current after approval. A change to any
// field the review described cancels before the photo or ordinary text starts.
test.each([
  'recipient',
  'selection',
  'model',
  'availability',
  'account',
] as const)(
  'changing the %s during approval cancels before any handoff',
  async mode => {
    const f = setupPhotoSend();
    const selected = f.input.selected as {
      recipient: string;
      modelId: string;
      selection: { providerId: string };
      option: { availability: { status: string } };
    };
    f.input.confirm.mockImplementationOnce(async () => {
      if (mode === 'recipient') selected.recipient = 'another recipient';
      if (mode === 'selection')
        selected.selection = { ...selected.selection, providerId: 'other' };
      if (mode === 'model') selected.modelId = 'other';
      if (mode === 'availability')
        selected.option = {
          ...selected.option,
          availability: { status: 'unavailable' },
        };
      if (mode === 'account') f.retire();
      return true;
    });
    await expect(createConversationPhotoImageSend(f.input)()).resolves.toEqual({
      status: 'cancelled',
    });
    expect(f.input.confirm).toHaveBeenCalledTimes(1);
    expect(f.startPhotoResponse).not.toHaveBeenCalled();
    expect(f.ordinaryStart).not.toHaveBeenCalled();
  },
);
