# Bundled nutrition reference data

Orot ships a read-only SQLite file of public Korean food nutrition data so food search works offline. The file holds public reference data only, never user data, so it is not encrypted and lives in the app bundle, apart from the SQLCipher user database. Neither the database nor the source files are committed: every app build downloads the pinned public files, verifies them, and builds the database. Searches and chosen foods never leave the device, and the app never calls a public API at run time.

| Item                                              | Location                                                                                                 |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Database in the app bundle                        | `Orot.app/nutrition-reference.sqlite`, written by the Xcode phase **Build nutrition reference database** |
| Manifest (datasets, hashes, counts, measurements) | `apps/mobile/src/nutritionReference/nutritionReferenceManifest.json`                                     |
| App build step                                    | `scripts/nutrition-reference/xcode-bundle.sh` → `bundle.mjs`                                             |
| Manifest rebuild for new portal files             | `scripts/nutrition-reference/build.mjs`                                                                  |
| On-device search                                  | `apps/mobile/src/nutritionReference/nutritionReferenceSearch.ts`                                         |
| Credits screen                                    | Settings > 데이터 출처 (`apps/mobile/src/routes/SettingsDataSourcesRoute.tsx`)                           |

## Sources and use condition

| Dataset                                          | Portal ID | Providers                                            |
| ------------------------------------------------ | --------- | ---------------------------------------------------- |
| 전국통합식품영양성분정보(음식)표준데이터         | 15100070  | 식품의약품안전처                                     |
| 전국통합식품영양성분정보(원재료성식품)표준데이터 | 15100065  | 농촌진흥청 국립식량과학원, 해양수산부 국립수산과학원 |
| 전국통합식품영양성분정보(가공식품)표준데이터     | 15100066  | 식품의약품안전처                                     |

The public data portal (data.go.kr) metadata for every file states the use condition "이용허락범위 제한 없음". The files themselves carry no license notice; the build counts use-condition terms inside each file and records the count (expected 0) in the manifest. Orot still credits all three agencies voluntarily, in Settings > 데이터 출처, with the wording stored in the manifest. Health supplements are not included.

## Refinement rules

- A blank source value stays missing (SQL `NULL`) and is never stored as 0; a source 0 stays 0. Values that are not numbers or are negative become missing.
- Rows without a food code or name are dropped, as are rows missing all of energy, carbohydrate, protein, and fat.
- When a food code repeats, the row with the latest creation date stays.
- Kept fields: code, name, representative name, category, manufacturer, serving references, food weight, nutrient basis, ten nutrients, source name, creation date. Import, distribution, report-number, and origin columns are never kept.
- Nutrients are stored as integer hundredths of the source unit.
- Each dataset can be switched off with `--include`, so one dataset can be withheld without blocking the others.

## App builds

The OrotMobile target runs **Build nutrition reference database** after its Resources phase, in Debug and Release alike. It calls `bundle.mjs` with the Node from `apps/mobile/ios/.xcode.env` (Node 22.13 or later, for `node:sqlite`):

1. For each of the four files pinned in the manifest, reuse the cached copy if its SHA-256 matches; otherwise download it from the manifest's `downloadUrl` (about 145 MB in total) and check its byte count and SHA-256.
2. Refine the verified files and write the SQLite file with the manifest's index mode (FTS5 trigram).
3. Check the data version, index mode, and food count of every dataset against the manifest.
4. Copy the result to `$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH/nutrition-reference.sqlite`, before code signing.

Failures stop the build with an `error:` line. This covers a missing or non-executable Node, a Node older than 22.13 (checked before `bundle.mjs` loads), a network failure, a non-200 response, an interrupted download, a hash or size mismatch, and a count mismatch. A mismatched download is deleted and is never cached. Nothing falls back to older data or to an app without the database.

Verified sources and built databases are cached outside the repository, in `~/Library/Caches/orot/nutrition-reference`; set `OROT_NUTRITION_REFERENCE_CACHE` to use another directory. The built file is cached by the pinned hashes and the refinement code, and it is checked again on every build; a cached build that fails the check is deleted and rebuilt from the verified sources. A repeat build only re-hashes the sources and copies the cached file, which takes well under a second. The first build downloads and refines in about 40 seconds on a fast connection. Builds behind an HTTP proxy need `NODE_USE_ENV_PROXY=1` so Node's `fetch` uses `HTTPS_PROXY`.

On GitHub Actions (`GITHUB_ACTIONS=true`), app builds default to `fixture` mode. That mode writes a four-food synthetic database (data version `synthetic-fixture`) with no network access, so CI never depends on the portal or the 137 MB download. Hosted CI builds are test products and are never installed for people. Set `OROT_NUTRITION_REFERENCE_MODE=download` to build the real data there, or `fixture` to skip the download locally for UI work.

## Updating the data

When the portal publishes new files, download them into a directory outside the repository and rename them to the `name` values in `scripts/nutrition-reference/sources.mjs`. Then update the file entries (`originalName`, `fileModifiedOn`, `downloadUrl`, portal dates) and run:

```sh
node scripts/nutrition-reference/build.mjs --source-dir <dir> --index trigram \
  --downloaded-on <YYYY-MM-DD> --measurements <measurements.json>
pnpm exec prettier --write apps/mobile/src/nutritionReference/nutritionReferenceManifest.json
```

The new manifest pins the new hashes and counts; commit only the manifest and code changes. The database it writes to `apps/mobile/ios/build/nutrition-reference/` is ignored by git. The manifest's `database.sha256` records the reference build for comparison; app builds do not require it, because a different SQLite version may lay out identical rows in different bytes.

The data version is `kr-food-<latest portal modification date>`. The tests do not download anything:

- `nutrition-reference-bundle.test.mjs` checks the manifest pins, attribution, and limits, and that no data file is tracked.
- `nutrition-reference-download.test.mjs` exercises download, verification, caching, failure, and fixture mode with a fake `fetch`.
- The refine and search tests use small synthetic data.

## Search index and measurements

Manual search keeps the existing exact and alias results first. Its local similarity fallback uses bounded indexed candidate probes rather than a full catalog scan. Bundles that advertise the optional manual kind indexes can seek a normalized name or manufacturer inside the selected category. Older bundles still work with bounded candidate probes and filter the resulting rows without requiring a migration or a different source dataset.

Exact and prefix matches use an index on the normalized name; contains matches use an FTS5 trigram index for queries of three or more characters and a scan in result order otherwise. Each ranking tier stops as soon as it has enough rows. The manifest records the selected reference build size and host-side search measurements against the limits of a 60 MB download increase, a 150 MB install increase, and 200 ms per keystroke. The measurement records its host and method so these values are not mistaken for device or IPA measurements. iPhone latency and the shipped IPA size increase have not been measured yet.
