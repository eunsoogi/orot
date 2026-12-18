import { act, screen } from '@testing-library/react-native';
import {
  mountClassificationReader,
  readerClose as close,
  readerModal,
  readerTopClose as top,
  readerWindowID,
} from '../testSupport/mountedClassificationReader';

test.each(['left', 'right'] as const)(
  '%s reader should not show top Close after an authentic short lateral receipt from a new window',
  async side => {
    const {
      reader,
      packet,
      compact,
      setParent,
      setChild,
      open,
      escape,
      unmount,
    } = await mountClassificationReader(side);
    try {
      await setParent(compact);
      await open('fullScreen');
      expect(reader().getByTestId(top)).toBeVisible();
      const short = {
        ...packet,
        attachedRailReceipt: '0debb32a-1dbf-407b-9de2-53f904211efc',
        navigationFrame: { ...packet.navigationFrame, height: 48 },
      };
      for (const unproven of [
        { attachedRailReceipt: undefined },
        { viewportBounds: undefined },
        { navigationWidth: 47 },
        { navigationFrame: { ...short.navigationFrame, x: 500 } },
        { viewportBounds: { x: 100, y: 0, width: 800, height: 600 } },
      ]) {
        await setChild({ ...short, ...unproven });
        expect(reader().getByTestId(top)).toBeVisible();
        expect(reader().queryByTestId(close + '-surface')).toBeNull();
      }
      const formerTop = reader().getByTestId(close).props.onPress;
      expect(typeof formerTop).toBe('function');
      await setChild(short);
      expect(reader().queryByTestId(close + '-surface')).toBeNull();
      expect(reader().queryByTestId(top)).toBeNull();
      await act(async () => formerTop());
      expect(screen.getByTestId(readerModal)).toBeVisible();
      await setChild({ windowDetached: readerWindowID });
      expect(reader().queryByTestId(close + '-surface')).toBeNull();
      expect(reader().queryByTestId(top)).toBeNull();
      await setChild(compact);
      expect(reader().getByTestId(top)).toBeVisible();
      await setChild(short);
      expect(reader().queryByTestId(top)).toBeNull();
      await setChild(packet);
      expect(reader().getByTestId(close + '-surface')).toHaveProp(
        'layoutMode',
        side,
      );
      expect(reader().queryByTestId(top)).toBeNull();
      // Return to a current short contour and dismiss using the original
      // native accessibility escape, not an action on the unadmitted side.
      await setChild(compact);
      await setChild(short);
      expect(reader().queryByTestId(close + '-surface')).toBeNull();
      expect(reader().queryByTestId(top)).toBeNull();
      await escape();
    } finally {
      await unmount();
    }
  },
);
