import { NativeModules } from 'react-native';
import {
  consumeVerifiedConversationFile,
  consumeVerifiedLocalFileText,
  pickConversationFile,
} from '../conversationFileNativeModule';

const receipt = {
  id: 'receipt',
  mediaType: 'application/pdf',
  byteCount: 100,
} as const;
const payload = {
  receiptId: receipt.id,
  mediaType: receipt.mediaType,
  byteCount: receipt.byteCount,
  contentHash: 'sha256:' + 'a'.repeat(64),
  sections: [{ text: 'Local document text', pageNumber: 1 }],
};

const consume = jest.fn();
const consumeOriginal = jest.fn();
const remove = jest.fn(async () => null);
beforeEach(() => {
  NativeModules.ConversationFilePickerModule = {
    consumeVerifiedLocalText: consume,
    consumeVerifiedOriginal: consumeOriginal,
    removeFile: remove,
  };
  consume.mockReset();
  remove.mockClear();
});

test('consumes an exact native PDF receipt and projects only validated text', async () => {
  consume.mockResolvedValue(payload);
  await expect(consumeVerifiedLocalFileText('draft', receipt)).resolves.toEqual(
    {
      status: 'available',
      contentHash: payload.contentHash,
      sections: payload.sections,
    },
  );
  expect(consume).toHaveBeenCalledWith(
    'draft',
    receipt.id,
    receipt.mediaType,
    receipt.byteCount,
  );
});

test.each([
  { ...payload, receiptId: 'different' },
  { ...payload, byteCount: 99 },
  { ...payload, mediaType: 'text/plain' },
  { ...payload, contentHash: 'arbitrary' },
  { ...payload, sections: [{ text: ' ', pageNumber: 1 }] },
  {
    ...payload,
    sections: [{ text: 'No missing page accepted', pageNumber: 2 }],
  },
  { ...payload, base64: 'binary-must-not-cross' },
])('rejects an invalid local extraction: %#', async altered => {
  consume.mockResolvedValue(altered);
  await expect(consumeVerifiedLocalFileText('draft', receipt)).resolves.toEqual(
    { status: 'unavailable' },
  );
});

test('reports an unreadable scan distinctly from a stale or retired receipt', async () => {
  consume.mockRejectedValue({ code: 'INVALID_CONTENT' });
  await expect(consumeVerifiedLocalFileText('draft', receipt)).resolves.toEqual(
    { status: 'unreadable' },
  );
  consume.mockRejectedValue({ code: 'UNAVAILABLE' });
  await expect(consumeVerifiedLocalFileText('draft', receipt)).resolves.toEqual(
    { status: 'unavailable' },
  );
});

test.each([
  {
    sections: Array.from({ length: 9 }, (_, index) => ({
      text: 'small',
      pageNumber: index + 1,
    })),
  },
  { sections: [{ text: '한'.repeat(22000), pageNumber: 1 }] },
  {
    sections: [
      { text: 'x'.repeat(40000), pageNumber: 1 },
      { text: 'x'.repeat(40000), pageNumber: 2 },
    ],
  },
])(
  'rejects local extraction outside its page or aggregate UTF-8 admission',
  async excess => {
    consume.mockResolvedValue({ ...payload, ...excess });
    await expect(
      consumeVerifiedLocalFileText('draft', receipt),
    ).resolves.toEqual({ status: 'size_exceeded' });
  },
);

test('aborts only the exact native receipt and cannot take an after-abort result', async () => {
  const controller = new AbortController();
  let complete!: () => void;
  consume.mockImplementation(
    () =>
      new Promise(resolve => {
        complete = () => resolve(payload);
      }),
  );
  const reading = consumeVerifiedLocalFileText(
    'draft',
    receipt,
    controller.signal,
  );
  controller.abort();
  complete();
  expect(remove).toHaveBeenCalledWith('draft', receipt.id);
  await expect(reading).resolves.toEqual({ status: 'cancelled' });
});

test.each([
  ['BUSY', 'busy'],
  ['CANCELLED', 'cancelled'],
  ['INVALID_SIZE', 'size_exceeded'],
] as const)('uses the closed native status %s', async (code, status) => {
  consume.mockRejectedValue({ code });
  await expect(consumeVerifiedLocalFileText('draft', receipt)).resolves.toEqual(
    { status },
  );
});

describe('the original with its text', () => {
  const original = { ...payload, base64: 'JVBERi0xLjQK' };
  const read = () => consumeVerifiedConversationFile('draft', receipt);

  test('returns the verified original together with the extracted pages', async () => {
    consumeOriginal.mockResolvedValue(original);
    await expect(read()).resolves.toEqual({
      status: 'available',
      contentHash: payload.contentHash,
      sections: payload.sections,
      original: {
        base64: original.base64,
        mediaType: receipt.mediaType,
        byteCount: receipt.byteCount,
      },
    });
  });

  test.each([
    ['missing', undefined],
    ['blank', [{ text: ' ', pageNumber: 1 }]],
    ['over the limit', [{ text: 'x'.repeat(70000), pageNumber: 1 }]],
  ])('%s text does not withhold the original', async (_name, sections) => {
    consumeOriginal.mockResolvedValue({ ...original, sections });
    await expect(read()).resolves.toMatchObject({
      status: 'available',
      sections: [],
      original: { base64: original.base64 },
    });
  });

  test.each([
    { ...original, base64: '' },
    { ...original, receiptId: 'different' },
    { ...original, contentHash: 'arbitrary' },
    { ...original, byteCount: 99 },
  ])('rejects an unverified original: %#', async altered => {
    consumeOriginal.mockResolvedValue(altered);
    await expect(read()).resolves.toEqual({ status: 'unavailable' });
  });
});

test('a picked file brings one displayable line of its name', async () => {
  const picked = {
    id: receipt.id,
    mediaType: receipt.mediaType,
    byteCount: receipt.byteCount,
  };
  const pickFile = jest.fn();
  NativeModules.ConversationFilePickerModule = { pickFile };
  pickFile.mockResolvedValueOnce({
    ...picked,
    name: ' Synthetic\n\u202Eresults.pdf ',
  });
  await expect(pickConversationFile('draft', 100)).resolves.toEqual({
    ...picked,
    name: 'Syntheticresults.pdf',
  });
  // A file without a usable name can still be sent.
  pickFile.mockResolvedValueOnce({ ...picked, name: 7 });
  await expect(pickConversationFile('draft', 100)).resolves.toEqual(picked);
});
