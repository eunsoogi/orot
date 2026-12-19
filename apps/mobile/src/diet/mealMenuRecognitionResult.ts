import type { StoredMeal } from '@orot/storage';
import type { DeferredPackageCheck } from './mealMenuCatalogPrintedEvidence';
import {
  menuNameKey,
  parseMealMenuRecognitionReply,
} from './mealMenuRecognitionResponse';
import { productLabelHintSeparator } from './mealMenuCatalogLabel';
import { sameExampleReference } from './mealMenuExamples';
import { hasRankedGenericDishTie } from './mealMenuCatalogAllRanked';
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

/** The same ranked public search supplies official nutrition for both entry
 * points. Existing local photo evidence can refine only the query text. */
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
    signal: input.signal,
    withhold: (key: string, scope?: DeferredPackageCheck) => {
      if (scope) deferredPackageChecks.set(key, scope);
      else withheld.add(key);
    },
    deferredPackageChecks,
    withholdDishTie: (key: string) => {
      dishTies.add(key);
    },
  };
  // This local read follows the model reply and never becomes a prompt input.
  const rankedPersonal =
    names.length &&
    resolveCatalog &&
    current() &&
    input.store.preparePersonalRanking
      ? await input.store.preparePersonalRanking().catch(() => null)
      : undefined;
  if (rankedPersonal === null)
    for (const name of names) withheld.add(menuNameKey(name));
  const catalog =
    names.length && current() && rankedPersonal !== null
      ? await resolveCatalog?.(
          names,
          current,
          hints,
          undefined,
          'all-ranked',
          printedEvidence,
          rankedPersonal,
        ).catch(() => {
          for (const name of names) withheld.add(menuNameKey(name));
          return undefined;
        })
      : undefined;
  // Legacy local evidence is checked only where the common public search did
  // not link a row. It can keep an existing private fallback restricted, not
  // choose or deny an official candidate.
  const unresolved = names.filter(name => !catalog?.has(menuNameKey(name)));
  const privatelyEligible = unresolved.filter(
    name => !withheld.has(menuNameKey(name)),
  );
  const printed =
    readPackageLabels &&
    privatelyEligible.length &&
    sent.ids.length &&
    current()
      ? await resolveCatalog?.(
          privatelyEligible,
          current,
          hints,
          undefined,
          'printed-label',
          printedEvidence,
        ).catch(() => undefined)
      : undefined;
  const personalCandidates = privatelyEligible.filter(name => {
    const key = menuNameKey(name);
    return !printed?.has(key) && !withheld.has(key);
  });
  const ordinary =
    personalCandidates.length && current()
      ? await resolveCatalog?.(
          personalCandidates,
          current,
          hints,
          undefined,
          undefined,
          printedEvidence,
        ).catch(() => undefined)
      : undefined;
  const hint = names.length === 1 ? hints?.[names[0]!] : undefined;
  const visibleProduct =
    Boolean(printed?.size || withheld.size || deferredPackageChecks.size) ||
    (typeof hint === 'string' && hint.includes(productLabelHintSeparator));
  const complete = input.store.complete.bind(input.store, meal.meal.id);
  const authority = {
    current,
    rankedPersonal: rankedPersonal ?? undefined,
    // Only unresolved, untagged names outside the package-evidence fence
    // may seek an exact personal definition in the owned write transaction.
    personalNames: new Set(
      personalCandidates
        .filter(
          name =>
            !withheld.has(menuNameKey(name)) &&
            !ordinary?.has(menuNameKey(name)) &&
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
    (!catalog?.size ||
      (names.length === 1 &&
        hasRankedGenericDishTie(catalog.get(menuNameKey(names[0]!))))) &&
    !visibleProduct &&
    rankedPersonal !== null &&
    (names.length === 1 ||
      (parsed.status === 'not_found' && text.trim() === '없음'))
  ) {
    const example = input.store.example.bind(input.store);
    const evidence = await boundedLocalEvidence(
      active => example(meal, () => active() && current(), resolveCatalog),
      3000,
    );
    if (evidence && current()) {
      // Independently owned visual evidence may specify a new query when
      // there is no official hit or the generic dish's true top score ties.
      const query = evidence.name;
      const candidate = (
        await resolveCatalog(
          [query],
          current,
          undefined,
          undefined,
          'all-ranked',
          printedEvidence,
          rankedPersonal,
        ).catch(() => undefined)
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
