import { manualMenuItem } from '../mealEdits';
import { defaultDisplay, shareLayout } from '../mealShareLayout';
import { mealExportChoice } from '../mealPhotoExport';
import { lookupFixture } from '../testSupport/mealMenuRecognitionTestSupport';

test('collage uses saved local dates, preserves timestamps and keeps personal details opt-in', async () => {
  const f = await lookupFixture();
  try {
    const menu = manualMenuItem('밥');
    const { meal, photos } = await f.addMeal('lunch', { photos: 2 });
    const stored = {
      meal: {
        ...meal,
        menuItems: [
          {
            ...menu,
            nutritionSource: 'ai_estimated' as const,
            nutrientsPerServing: {
              ...menu.nutrientsPerServing,
              energyKcal: 315,
            },
          },
        ],
      },
      photos,
      deletedAt: null,
      menuRecognition: null,
    };
    const choice = mealExportChoice(stored, null);
    const layout = shareLayout([choice], defaultDisplay);
    expect(layout.heading).not.toBe('');
    expect(layout.items[0]!.caption).toContain('밥');
    expect(layout.items[0]!.caption).not.toMatch(/315|3명|AI 추정/);
    const opted = shareLayout([choice], {
      ...defaultDisplay,
      party: true,
      nutrition: true,
      menu: false,
      collage: false,
      brand: false,
    });
    expect(opted.heading).toBe('');
    expect(opted.items[0]!.caption).toMatch(/AI 추정 포함 · 일부 미입력/);
    expect(opted.items[0]!.caption).toContain('315kcal');
    expect(opted.items[0]!.caption).not.toMatch(/밥|오롯/);
    expect(opted.items[0]!.text).toBe(layout.items[0]!.text);
    const next = mealExportChoice(
      { ...stored, meal: { ...meal, occurredAt: '2026-12-08T12:00:00.000Z' } },
      null,
    );
    expect(shareLayout([choice, next], defaultDisplay).available).toBe(false);
    expect(shareLayout(Array(5).fill(choice), defaultDisplay).available).toBe(
      false,
    );
  } finally {
    f.close();
  }
});
