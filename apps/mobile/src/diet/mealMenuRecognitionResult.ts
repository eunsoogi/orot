import type { StoredMeal } from '@orot/storage';
import {
  menuNameKey,
  parseMealMenuRecognitionReply,
} from './mealMenuRecognitionResponse';
import { sameExampleReference, type MealMenuExample } from './mealMenuExamples';
import type { MealMenuRecognitionInput } from './mealMenuRecognition';

async function boundedExample(get: () => Promise<MealMenuExample | undefined>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      get().catch(() => undefined),
      new Promise<undefined>(resolve => {
        timer = setTimeout(resolve, 3000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** The current provider's reply is unchanged. Private history can only refine
 * a plausible single catalog name or support an explicit "없음"; the current
 * catalog supplies nutrients, never a historical meal's portions or snapshots. */
export async function completeMealMenuReply(
  input: MealMenuRecognitionInput,
  meal: StoredMeal,
  text: string,
  current: () => boolean,
  now: () => string,
) {
  const parsed = parseMealMenuRecognitionReply(text);
  const names = parsed.status === 'names' ? parsed.names : [];
  const hints = parsed.status === 'names' ? parsed.catalogHints : undefined;
  const catalog = names.length
    ? await input.resolveCatalog?.(names, current, hints).catch(() => undefined)
    : undefined;
  const complete = input.store.complete.bind(input.store, meal.meal.id);
  const fallback = names.length ? { names, catalog } : undefined;
  if (
    current() &&
    input.resolveCatalog &&
    input.store.example &&
    (names.length === 1 ||
      (parsed.status === 'not_found' && text.trim() === '없음'))
  ) {
    const evidence = await boundedExample(() =>
      input.store.example!(meal, current),
    );
    if (evidence && current()) {
      const query = names[0] ?? evidence.name;
      const candidate = (
        await input
          .resolveCatalog([query], current, hints, evidence.reference)
          .catch(() => undefined)
      )?.get(menuNameKey(query));
      if (
        candidate &&
        sameExampleReference(candidate.foodRef, evidence.reference) &&
        current()
      ) {
        const learnedCatalog = new Map([
          [menuNameKey(candidate.name), candidate],
        ]);
        const fill = await complete([candidate.name], now(), {
          evidence,
          fallback,
          catalog: learnedCatalog,
          current,
        });
        return { status: 'not_found' as const, fill };
      }
    }
  }
  const fill =
    fallback && current()
      ? await complete(fallback.names, now(), { catalog, current })
      : null;
  return { status: parsed.status, fill };
}
