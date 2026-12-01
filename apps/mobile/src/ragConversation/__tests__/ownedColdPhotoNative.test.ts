import {
  openOwnedColdPhotoDisplay,
  type OwnedColdPhotoNativePort,
} from '../ownedColdPhotoNative';

const routeId = '11111111-1111-4111-8111-111111111111';
const token = '22222222-2222-4222-8222-222222222222';
const ownerId = 'photo-reply:' + 'a'.repeat(32);
const otherId = 'photo-reply:' + 'b'.repeat(32);
const jpegs = ['/9j/C//Z', '/9j/DP/Z'];

function fixture() {
  const route = new AbortController();
  let loss = (_: unknown) => {};
  const port = {
    openOwnedColdPhotoDisplay: jest.fn(
      async (_: string): Promise<unknown> => token,
    ),
    isOwnedColdPhotoDisplayCurrent: jest.fn(() => true),
    admitsOwnedColdPhotoReply: jest.fn(
      (_token: string, reply: string) => reply === ownerId,
    ),
    readOwnedColdPhotoReply: jest.fn(async (): Promise<unknown> => ({
      token,
      replyId: ownerId,
      jpegs,
    })),
    releaseOwnedColdPhotoReply: jest.fn(),
    closeOwnedColdPhotoDisplay: jest.fn(),
    subscribeRetirement: jest.fn(listener => {
      loss = listener;
      return () => {};
    }),
  } satisfies OwnedColdPhotoNativePort;
  return {
    port,
    route,
    retire: (id: string) => loss(id),
    open: () => openOwnedColdPhotoDisplay(port, routeId, 7, route.signal),
  };
}

test('native admission, not archive identity, owns the exact ordered display loan', async () => {
  const f = fixture();
  const loan = (await f.open())!;
  const request = new AbortController();
  expect(f.port.openOwnedColdPhotoDisplay).toHaveBeenCalledWith(routeId);
  await expect(loan.read(otherId, request.signal)).resolves.toBeNull();
  expect(f.port.readOwnedColdPhotoReply).not.toHaveBeenCalled();
  await expect(loan.read(ownerId, request.signal)).resolves.toEqual({
    photoReplyId: ownerId,
    generation: loan.generation,
    jpegs,
  });
  expect(f.port.releaseOwnedColdPhotoReply).not.toHaveBeenCalled();
  f.retire(routeId);
  expect(loan.signal.aborted).toBe(false);
  f.retire(token);
  expect(loan.signal.aborted).toBe(true);
  expect(f.port.releaseOwnedColdPhotoReply).toHaveBeenCalledWith(
    token,
    ownerId,
  );
  expect(f.port.closeOwnedColdPhotoDisplay).toHaveBeenCalledTimes(1);
});

test.each([
  'missing loan',
  'wrong reply',
  'invalid member',
  'deleted during read',
] as const)(
  'cold photo cannot reach the mounted consumer for %s',
  async mode => {
    const f = fixture();
    if (mode === 'missing loan') {
      f.port.openOwnedColdPhotoDisplay.mockResolvedValueOnce(null);
      await expect(f.open()).resolves.toBeUndefined();
      expect(f.port.readOwnedColdPhotoReply).not.toHaveBeenCalled();
      return;
    }
    const loan = (await f.open())!;
    f.port.readOwnedColdPhotoReply.mockImplementationOnce(async () => {
      if (mode === 'deleted during read') f.retire(token);
      return {
        token,
        replyId: mode === 'wrong reply' ? otherId : ownerId,
        jpegs:
          mode === 'invalid member' ? [jpegs[0], 'file:///foreign'] : jpegs,
      };
    });
    await expect(
      loan.read(ownerId, new AbortController().signal),
    ).resolves.toBeNull();
    expect(f.port.releaseOwnedColdPhotoReply).toHaveBeenCalledTimes(1);
    f.route.abort();
    expect(f.port.closeOwnedColdPhotoDisplay).toHaveBeenCalledTimes(1);
  },
);

test('a native token that arrives after route retirement is closed immediately', async () => {
  const f = fixture();
  const pending = f.open();
  f.route.abort();
  await expect(pending).resolves.toBeUndefined();
  expect(f.port.closeOwnedColdPhotoDisplay).toHaveBeenCalledWith(token);
});
