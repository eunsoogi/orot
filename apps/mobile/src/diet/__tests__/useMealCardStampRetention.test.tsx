import { act, renderHook } from '@testing-library/react-native';
import type { DietRepository } from '../dietRepository';
import type { StampedDietRepository } from '../stampedDietRepository';
import { useMealCardStamp } from '../useMealCardStamp';

const settled = (stamped: string) => ({ status: 'ready' as const, stamped });
const request = (key: string) => ({ id: 'photo', key, text: 'synthetic' });
jest.mock('../dietSession', () => ({
  useDietSession: () => [{ revision: 1 }],
}));

test.each([false, true])(
  'retains only a shown image and drops an old date request (painted %s)',
  async painted => {
    const release: (() => void)[] = [];
    const prepare = jest.fn<
      ReturnType<StampedDietRepository['stampedCardPhotos']>,
      Parameters<StampedDietRepository['stampedCardPhotos']>
    >(() => new Promise<void>(resolve => release.push(resolve)));
    const repository: DietRepository = Object.assign({} as DietRepository, {
      stampedCardPhotos: prepare,
    });
    let mayRead = true;
    let mayRetain = true;
    const frames: FrameRequestCallback[] = [];
    const raf = jest
      .spyOn(globalThis, 'requestAnimationFrame')
      .mockImplementation(callback => frames.push(callback));
    const input = (key: string) => ({
      request: request(key),
      enabled: true,
      current: () => mayRead,
      retainSettled: () => mayRetain,
    });
    const useStampUnderTest = (props: ReturnType<typeof input>) =>
      useMealCardStamp(repository, props);
    const view = await renderHook(useStampUnderTest, {
      initialProps: input('date-a'),
    });
    try {
      await act(async () => frames.shift()?.(0));
      expect(prepare).toHaveBeenCalledTimes(1);
      const [, finishPrevious] = prepare.mock.calls[0]!;
      const previous = settled('file:///old-card.jpg');
      if (painted) {
        await act(() => finishPrevious('photo', previous));
        expect(view.result.current.results).toEqual({ photo: previous });
      }
      await act(async () => {
        if (!painted) finishPrevious('photo', previous);
        mayRead = false;
        await view.rerender(input('date-a'));
      });
      expect(view.result.current.results).toEqual(
        painted ? { photo: previous } : null,
      );
      mayRetain = false;
      await view.rerender(input('date-a'));
      expect(view.result.current.results).toBeNull();
      mayRead = true;
      mayRetain = true;
      await view.rerender(input('date-b'));
      expect(view.result.current.results).toBeNull();
      await act(async () => frames.shift()?.(1));
      expect(prepare).toHaveBeenCalledTimes(2);
      expect(prepare.mock.calls[1]?.[0]).toEqual([request('date-b')]);
      await act(() => finishPrevious('photo', previous));
      expect(view.result.current.results).toBeNull();
    } finally {
      await view.unmount();
      release.forEach(settle => settle());
      raf.mockRestore();
    }
  },
);
