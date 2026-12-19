import type { StoredMeal } from '@orot/storage';
import type { DeferredPackageCheck } from './mealMenuCatalogPrintedEvidence';
import {
  menuNameKey,
  parseMealMenuRecognitionReply,
} from './mealMenuRecognitionResponse';
import { productLabelHintSeparator } from './mealMenuCatalogLabel';
import { sameExampleReference } from './mealMenuExamples';
import type { MealMenuRecognitionInput } from './mealMenuRecognition';
import {
  decodeMealPhotoPackageEvidence,
  type MealPhotoPackageLabelGroup,
} from './mealPhotoPackageEvidence';

async function boundedLocalEvidence<T>(
  get: (active: () => boolean) => Promise<T | undefined>,
  timeoutMs: number,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = true;
  try {
    return await Promise.race([
      get(() => active).catch(() => undefined),
      new Promise<undefined>(resolve => {
        timer = setTimeout(() => resolve(undefined), timeoutMs);
      }),
    ]);
  } finally {
    active = false;
    clearTimeout(timer);
  }
}

/** The provider reply and prompt stay unchanged. Device-only printed labels can
 * corroborate a recognized food's exact catalog product before fuzzy retrieval.
 * History may refine one name, but only the current catalog supplies nutrition. */
export async function completeMealMenuReply(
  input: MealMenuRecognitionInput,
  meal: StoredMeal,
  text: string,
  current: () => boolean,
  now: () => string,
  sent: { readonly ids: readonly string[]; readonly startedAt: string },
  readPackageLabels?: () => Promise<
    readonly MealPhotoPackageLabelGroup[] | undefined
  >,
) {
  const { resolveCatalog } = input;
  const parsed = parseMealMenuRecognitionReply(text);
  const names = parsed.status === 'names' ? parsed.names : [];
  const hints = parsed.status === 'names' ? parsed.catalogHints : undefined;
  const returnedGroups =
    readPackageLabels && resolveCatalog && current() && names.length > 0
      ? await boundedLocalEvidence(readPackageLabels, 1400)
      : undefined;
  const groups = decodeMealPhotoPackageEvidence(sent.ids, returnedGroups);
  const withheld = new Set<string>();
  const dishTies = new Set<string>();
  const deferredPackageChecks = new Map<string, DeferredPackageCheck>();
  const printedEvidence = {
    groups: groups ?? [],
    admittedPhotoIds: sent.ids,
    withhold: (key: string, scope?: DeferredPackageCheck) => {
      if (scope) deferredPackageChecks.set(key, scope);
      else withheld.add(key);
    },
    deferredPackageChecks,
    withholdDishTie: (key: string) => {
      dishTies.add(key);
    },
  };
  const printed =
    readPackageLabels && names.length && sent.ids.length && current()
      ? await resolveCatalog?.(
          names,
          current,
          hints,
          undefined,
          'printed-label',
          printedEvidence,
        ).catch(() => undefined)
      : undefined;
  const unresolved = names.filter(name => {
    const key = menuNameKey(name);
    return !printed?.has(key) && !withheld.has(key);
  });
  const ordinary =
    unresolved.length && current()
      ? await resolveCatalog?.(
          unresolved,
          current,
          hints,
          undefined,
          undefined,
          printedEvidence,
        ).catch(() => undefined)
      : undefined;
  const catalog = printed?.size
    ? new Map([...(ordinary ?? []), ...printed])
    : ordinary;
  const hint = names.length === 1 ? hints?.[names[0]!] : undefined;
  const visibleProduct =
    Boolean(printed?.size || withheld.size || deferredPackageChecks.size) ||
    (typeof hint === 'string' && hint.includes(productLabelHintSeparator));
  const complete = input.store.complete.bind(input.store, meal.meal.id);
  const authority = {
    current,
    // Only unresolved, untagged names outside the package-evidence fence
    // may seek an exact personal definition in the owned write transaction.
    personalNames: new Set(
      unresolved
        .filter(
          name =>
            !withheld.has(menuNameKey(name)) &&
            !dishTies.has(menuNameKey(name)) &&
            !deferredPackageChecks.has(menuNameKey(name)) &&
            !hints?.[name]?.includes(productLabelHintSeparator),
        )
        .map(menuNameKey),
    ),
    source: {
      startedAt: sent.startedAt,
      photos: meal.photos.filter(photo => sent.ids.includes(photo.id)),
    },
  };
  const fallback = names.length ? { names, catalog } : undefined;
  if (
    current() &&
    resolveCatalog &&
    input.store.example &&
    !visibleProduct &&
    (names.length === 1 ||
      (parsed.status === 'not_found' && text.trim() === '없음'))
  ) {
    const example = input.store.example.bind(input.store);
    const evidence = await boundedLocalEvidence(
      active => example(meal, () => active() && current(), resolveCatalog),
      3000,
    );
    if (evidence && current()) {
      const query = names[0] ?? evidence.name;
      const candidate = (
        await resolveCatalog([query], current, hints, evidence.reference).catch(
          () => undefined,
        )
      )?.get(menuNameKey(query));
      if (
        candidate?.name === evidence.name &&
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
          ...authority,
        });
        return { status: 'not_found' as const, fill };
      }
    }
  }
  const fill =
    fallback && current()
      ? await complete(fallback.names, now(), { catalog, ...authority })
      : null;
  return { status: parsed.status, fill };
}
