# Bundled nutrition reference data

Orot ships a read-only SQLite file of public Korean food nutrition data so food search works offline. The file holds public reference data only, never user data, so it is not encrypted and lives in the app bundle, apart from the SQLCipher user database. Searches and chosen foods never leave the device, and the app never calls a public API at run time.

| Item | Location |
| --- | --- |
| Database (bundle resource) | `apps/mobile/ios/OrotMobile/NutritionReference/nutrition-reference.sqlite` |
| Manifest (datasets, hashes, counts, measurements) | `apps/mobile/src/nutritionReference/nutritionReferenceManifest.json` |
| Rebuild script | `scripts/nutrition-reference/build.mjs` |
| On-device search | `apps/mobile/src/nutritionReference/nutritionReferenceSearch.ts` |
| Credits screen | Settings > 데이터 출처 (`apps/mobile/src/routes/SettingsDataSourcesRoute.tsx`) |

## Sources and use condition

| Dataset | Portal ID | Providers |
| --- | --- | --- |
| 전국통합식품영양성분정보(음식)표준데이터 | 15100070 | 식품의약품안전처 |
| 전국통합식품영양성분정보(원재료성식품)표준데이터 | 15100065 | 농촌진흥청 국립식량과학원, 해양수산부 국립수산과학원 |
| 전국통합식품영양성분정보(가공식품)표준데이터 | 15100066 | 식품의약품안전처 |

The public data portal (data.go.kr) metadata for every file states the use condition "이용허락범위 제한 없음". The files themselves carry no license notice; the build counts use-condition terms inside each file and records the count (expected 0) in the manifest. Orot still credits all three agencies voluntarily, in Settings > 데이터 출처, with the wording stored in the manifest. Health supplements are not included.

## Refinement rules

- A blank source value stays missing (SQL `NULL`) and is never stored as 0; a source 0 stays 0. Values that are not numbers or are negative become missing.
- Rows without a food code or name are dropped, as are rows missing all of energy, carbohydrate, protein, and fat.
- When a food code repeats, the row with the latest creation date stays.
- Kept fields: code, name, representative name, category, manufacturer, serving references, food weight, nutrient basis, ten nutrients, source name, creation date. Import, distribution, report-number, and origin columns are never kept.
- Nutrients are stored as integer hundredths of the source unit.
- Each dataset can be switched off with `--include`, so one dataset can be withheld without blocking the others.

## Rebuilding

The source CSV files are not committed; the processed-food file alone exceeds GitHub's 100 MB file limit. Download the four CSV files from the links in the manifest into a directory outside the repository, verify their SHA-256 against the manifest, rename them to the `name` values in `scripts/nutrition-reference/sources.mjs`, then run:

```sh
node scripts/nutrition-reference/build.mjs --source-dir <dir> --index trigram \
  --downloaded-on <YYYY-MM-DD> --measurements <measurements.json>
pnpm exec prettier --write apps/mobile/src/nutritionReference/nutritionReferenceManifest.json
```

The data version is `kr-food-<latest portal modification date>`. CI does not download anything: `scripts/ci/tests/nutrition-reference-bundle.test.mjs` checks the committed database against the manifest hash, row counts, schema, and size limits, and the search tests build small synthetic databases.

## Search index and measurements

Exact and prefix matches use an index on the normalized name; contains matches use an FTS5 trigram index for queries of three or more characters and a scan in result order otherwise. Each ranking tier stops as soon as it has enough rows. The manifest records sizes and Mac latencies for the three index options measured (none, trigram, two-character gram table) against the limits of a 60 MB download increase, a 150 MB install increase, and 200 ms per keystroke. iPhone latency and the shipped IPA size increase have not been measured yet.
