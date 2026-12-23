import { readerDirectClose as dock } from '../testSupport/classificationModalWitnesses';
import { act, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import {
  mountClassificationReader,
  readerClose as close,
  readerTopClose as top,
  readerWindowID,
} from '../testSupport/mountedClassificationReader';

const guard = 'classification-reader-protected-band';

test.each(['left', 'right'] as const)(
  '%s reader has no actionable top Close while its own sidebar is unmeasured',
  async side => {
    const {
      importEvents,
      reader,
      packet,
      compact,
      setParent,
      setChild,
      open,
      escape,
      unmount,
    } = await mountClassificationReader(side);
    const expectWait = () => {
      expect(reader().queryByTestId(top)).toBeNull();
      expect(reader().queryByTestId(dock)).toBeNull();
      expect(reader().queryByTestId(guard)).toBeNull();
      expect(
        reader().queryByTestId(close, { includeHiddenElements: true }),
      ).toBeNull();
    };
    const bodyInset = () => {
      const nativeArea = reader().getByTestId(
        'classification-reader-safe-body',
      );
      const prop = side === 'left' ? 'paddingLeft' : 'paddingRight';
      return StyleSheet.flatten(nativeArea.props.style)[prop];
    };
    try {
      await setParent(packet);
      expect(screen.getByTestId('navigation-right-rail')).toHaveProp(
        'layoutMode',
        side,
      );
      await open('overFullScreen');
      expectWait();
      const initialPadding = bodyInset();
      expect(initialPadding).toBeGreaterThan(44);
      await escape();

      await open('overFullScreen');
      await setChild({
        ...packet,
        hingeObservationPending: true,
        navigationSide: undefined,
        navigationFrame: undefined,
        attachedRailReceipt: undefined,
      });
      expectWait();
      expect(bodyInset()).toBe(initialPadding);
      await setChild(packet);
      expect(reader().getByTestId(close + '-surface')).toHaveProp(
        'layoutMode',
        side,
      );
      expect(reader().queryByTestId(top)).toBeNull();
      expect(reader().queryByTestId(dock)).toBeNull();
      expect(reader().queryByTestId(guard)).toBeNull();
      expect(bodyInset()).toBe(initialPadding);

      await setChild({ windowDetached: readerWindowID });
      expectWait();
      expect(bodyInset()).toBe(initialPadding);
      await setChild(compact);
      const formerTop = reader().getByTestId(close).props.onPress;
      expect(typeof formerTop).toBe('function');
      expect(reader().queryByTestId(top)).toBeNull();
      expect(reader().queryByTestId(guard)).toBeNull();
      expect(reader().getByTestId(dock)).toBeVisible();
      await setChild(packet);
      expect(reader().queryByTestId(top)).toBeNull();
      await act(async () => formerTop());
      expect(reader().getByTestId(close + '-surface')).toBeVisible();
      expect(importEvents).not.toHaveBeenCalled();
    } finally {
      await unmount();
    }
  },
);
