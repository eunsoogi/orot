import { groupMealPhotosByTime } from '../src';

const at = (time: string, id = time) => ({ id, capturedAt: `2026-12-07T${time}:00.000Z` });

describe('meal grouping of photos added together', () => {
  it('suggests 12:00 and 12:10 as one meal and 12:50 as another (AC-T3)', () => {
    const groups = groupMealPhotosByTime([at('03:50'), at('03:00'), at('03:10')]);
    expect(groups.map((group) => group.map((photo) => photo.id))).toEqual([
      ['03:00', '03:10'],
      ['03:50'],
    ]);
  });

  it('chains photos while each is within 30 minutes of the previous one', () => {
    const groups = groupMealPhotosByTime([at('03:00'), at('03:30'), at('04:00'), at('04:31')]);
    expect(groups.map((group) => group.length)).toEqual([3, 1]);
  });

  it('keeps 100 close photos in one meal, in time order', () => {
    const photos = Array.from({ length: 100 }, (_, index) => ({
      id: `${index}`,
      capturedAt: new Date(Date.parse('2026-12-07T03:00:00.000Z') + index * 1000).toISOString(),
    }));
    expect(groupMealPhotosByTime([...photos].reverse())).toEqual([photos]);
  });

  it('returns no meals for no photos', () => {
    expect(groupMealPhotosByTime([])).toEqual([]);
  });
});
