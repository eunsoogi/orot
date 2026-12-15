import { attachmentPopoverLayout } from '../attachmentPopoverLayout';

const zero = { left: 0, right: 0, top: 0, bottom: 0 };
const phone = {
  width: 390,
  height: 844,
  fontScale: 1,
  insets: { ...zero, top: 59, bottom: 34 },
  viewport: { ...zero, bottom: 83 },
  keyboard: 0,
  anchor: { x: 20, y: 700, width: 44, height: 44 },
};

test('the card grows from the lower leading corner of the plus and fits five compact rows', () => {
  const position = attachmentPopoverLayout(phone);
  expect(position.left).toBe(phone.anchor.x);
  expect(phone.height - position.bottom).toBe(phone.anchor.y + 44);
  expect(position.maxWidth).toBeLessThan(phone.width);
  expect(position.maxHeight).toBeGreaterThanOrEqual(48 * 5 + 24);
});

test.each([
  { width: 320, height: 568, keyboard: 0, left: 0, right: 0, fontScale: 1 },
  { width: 390, height: 844, keyboard: 345, left: 0, right: 0, fontScale: 1 },
  {
    width: 852,
    height: 393,
    keyboard: 184,
    left: 110,
    right: 50,
    fontScale: 3.1,
  },
  { width: 588, height: 422, keyboard: 0, left: 0, right: 116, fontScale: 2.9 },
  {
    width: 292,
    height: 476,
    keyboard: 200,
    left: 46,
    right: 0,
    fontScale: 3.1,
  },
])(
  'keeps $width by $height inside safe areas, keyboard and side navigation after rotation',
  data => {
    const { left, right, keyboard, height, width } = data;
    for (const anchor of [
      undefined,
      phone.anchor,
      { ...phone.anchor, x: 888, y: 900 },
    ]) {
      const box = attachmentPopoverLayout({
        ...phone,
        ...data,
        anchor,
        viewport: { ...zero, left, right },
      });
      expect(box.left).toBeGreaterThanOrEqual(left + 8);
      expect(box.left + box.maxWidth).toBeLessThanOrEqual(width - right - 8);
      expect(box.bottom).toBeGreaterThanOrEqual(
        Math.max(keyboard, phone.insets.bottom) + 8,
      );
      expect(height - box.bottom - box.maxHeight).toBeGreaterThanOrEqual(
        phone.insets.top + 8,
      );
      expect(box.maxHeight).toBeGreaterThanOrEqual(44);
      if (width === 320) expect(box.maxHeight).toBeGreaterThanOrEqual(264);
      if (width === 852) expect(box.maxHeight).toBeLessThan(264);
    }
  },
);

test.each([0, 1])(
  'stays in usable split pane %s even with a large text size',
  side => {
    const regions = [
      { x: 0, y: 0, width: 354, height: 680 },
      { x: 384, y: 0, width: 360, height: 680 },
    ];
    const pane = regions[side];
    const box = attachmentPopoverLayout({
      ...phone,
      regions,
      width: 744,
      height: 680,
      fontScale: 3,
      anchor: { ...phone.anchor, x: pane.x + 18, y: 515 },
    });
    expect(box.left).toBeGreaterThanOrEqual(pane.x + 8);
    expect(box.left + box.maxWidth).toBeLessThanOrEqual(
      pane.x + pane.width - 8,
    );
    expect(box.bottom).toBe(680 - 559);
  },
);
