import { navigationRailPresentation } from '../navigationRailPresentation';

test('keyboard suspension retains only a rail admitted by its exact nominal allocation', () => {
  const layout = {
    placement: 'right' as const,
    reservedRightWidth: 60,
    contentWidth: 400,
    windowHeight: 365,
    railTopInset: 20,
    railBottomInset: 20,
    railRightInset: 12,
    systemBottomInset: 0,
  };
  const plan = (windowHeight: number, keyboard: number) =>
    navigationRailPresentation(
      { ...layout, windowHeight },
      keyboard,
      true,
      1,
      1,
      true,
      [{}],
    );
  for (const keyboard of [0, 1, 9, 30]) {
    const tooShort = plan(365, keyboard);
    expect(tooShort.rightLayout).toBeUndefined();
    expect(tooShort.keyboardSuspended).toBe(false);
  }
  const ready = plan(370, 0);
  expect(ready.rightLayout).toBeDefined();
  expect(ready.pageDock.railTopInset).toBe(80);
  expect(ready.keyboardSuspended).toBe(false);
  const resumed = plan(370, 8);
  expect(resumed.rightLayout).toBeDefined();
  expect(resumed.keyboardSuspended).toBe(false);
  expect(resumed.pageDock.railTopInset).toBe(80);
  const suspended = plan(370, 9);
  expect(suspended.rightLayout).toBeDefined();
  expect(suspended.keyboardSuspended).toBe(true);
});

test('a tight mixed group keeps both real actions via the existing tab and Back group', () => {
  const layout = {
    placement: 'right' as const,
    reservedRightWidth: 60,
    contentWidth: 400,
    windowHeight: 434,
    railTopInset: 20,
    railBottomInset: 20,
    railRightInset: 12,
    systemBottomInset: 0,
  };
  const mixed = [
    { railAnchor: 'top' as const },
    { railAnchor: 'bottom' as const },
  ];
  const plan = (windowHeight: number, keyboard: number) =>
    navigationRailPresentation(
      { ...layout, windowHeight },
      keyboard,
      true,
      1,
      2,
      true,
      mixed,
    );
  for (const keyboard of [0, 8]) {
    const tight = plan(434, keyboard);
    expect(tight.rightLayout).toBeDefined();
    expect(tight.pageDock.capacity).toBe(2);
    expect(tight.pageDock.railTopInset).toBe(20);
    expect(tight.pinRightBack).toBe(false);
    expect(
      tight.height -
        tight.pageDock.railBottomInset -
        tight.pageDock.railTopInset,
    ).toBe(120);
  }
  const wide = plan(442, 0);
  expect(wide.pinRightBack).toBe(true);
  expect(wide.pageDock.capacity).toBe(2);
  expect(wide.pageDock.railTopInset).toBe(80);
  const keyboardTight = plan(442, 9);
  expect(keyboardTight.pinRightBack).toBe(false);
  expect(keyboardTight.pageDock.capacity).toBe(2);
  expect(keyboardTight.keyboardSuspended).toBe(false);
});

test('keeps a bottom rail exclusion that extends further up than the keyboard', () => {
  const physical = {
    placement: 'right',
    physicalRail: true,
    reservedRightWidth: 72,
    contentWidth: 900,
    windowHeight: 620,
    railTopInset: 40,
    railBottomInset: 220,
    railRightInset: 12,
    systemBottomInset: 0,
  } as const;
  const result = navigationRailPresentation(
    physical,
    130,
    true,
    0,
    1,
    false,
    [],
    true,
  );
  expect(result.rightLayout).toBe(physical);
  expect(result.height).toBe(490);
  expect(result.bottomInset).toBe(90);
  expect(result.height - (result.bottomInset ?? 0)).toBe(400);
});
