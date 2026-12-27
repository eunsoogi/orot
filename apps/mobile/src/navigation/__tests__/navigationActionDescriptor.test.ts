import { pageActionDescriptor } from '../navigationActionDescriptor';

const share = {
  id: 'share',
  label: 'Share',
  accessibilityLabel: 'Share meals',
  testID: 'meal-share',
  onPress: jest.fn(),
};

describe('page action availability', () => {
  it('marks an available action as paused while its whole group is blocked', () => {
    expect(pageActionDescriptor(share, true)).toMatchObject({
      disabled: true,
      paused: true,
    });
  });

  it('never presents an unavailable action as merely paused', () => {
    const unavailable = { ...share, disabled: true };
    for (const blocked of [false, true]) {
      const descriptor = pageActionDescriptor(unavailable, blocked);
      expect(descriptor.disabled).toBe(true);
      expect(descriptor).not.toHaveProperty('paused');
    }
  });

  it('keeps the payload of an available action unchanged', () => {
    expect(pageActionDescriptor(share, false)).not.toHaveProperty('paused');
  });
});
