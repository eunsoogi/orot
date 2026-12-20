import * as native from '../measureModalScrollCloseFrames';

export function mockMeasuredModalBody() {
  // The stock host closure still measures its own root and ScrollView; this
  // supplies only the native adapter response in a geometry-free Jest host.
  let height = 132;
  let hold = false;
  let settle: (() => void) | undefined;
  const bridge = jest
    .spyOn(native, 'measureModalScrollCloseFrames')
    .mockImplementation((root, scroll, publish) => {
      if (!root || !scroll)
        throw new Error('Expected the committed native modal');
      const receive = () =>
        publish({
          rootSize: { width: 880, height: 760 },
          clip: { x: 0, y: 34, width: 880, height: 710 },
          content: { x: 0, y: 34, width: 880, height },
        });
      if (hold) settle = receive;
      else receive();
    });
  return {
    count: () => bridge.mock.calls.length,
    resize: (next: number) => {
      height = next;
    },
    hold: () => {
      hold = true;
    },
    release: () => {
      hold = false;
      settle?.();
    },
    restore: () => bridge.mockRestore(),
  };
}
