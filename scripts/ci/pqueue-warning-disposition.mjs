import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, isAbsolute, relative, resolve } from 'node:path';

import { officialPnpmOwner, readOfficialPnpmGraph } from './official-pnpm-warning-owner.mjs';

const undeclaredWarning =
  /^(.+\/main\.jsbundle):(\d+):(\d+): warning: the variable "([A-Za-z_$][\w$]*)" was not declared in .+$/;
const sha256 = (content) => createHash('sha256').update(content).digest('hex');

// Use the same public Metro source-map dependency as React Native's stock map composer.
export function metroSourceMap(repositoryRoot) {
  const require = createRequire(resolve(repositoryRoot, 'apps/mobile/package.json'));
  const reactNative = realpathSync(require.resolve('react-native/package.json'));
  return createRequire(reactNative)('metro-source-map');
}

export function isHermesUndeclaredWarning(line) {
  return undeclaredWarning.test(line);
}

function hasTokenAt(lines, line, column, token) {
  const text = lines[line - 1] ?? '';
  const candidate = text.slice(column, column + token.length);
  return (
    candidate === token &&
    !/[\w$]/.test(text[column - 1] ?? '') &&
    !/[\w$]/.test(text[column + token.length] ?? '')
  );
}

/** Accept only exact mapped original tokens owned by a verified official installed dependency. */
export function createHermesWarningClassifier({
  mapPath,
  graph,
  Consumer,
  reportOrigin = () => {},
}) {
  let verified;
  const sources = new Map();
  let bundlePath;
  return (line) => {
    const match = undeclaredWarning.exec(line);
    if (!match) return false;
    const [, path, generatedLine, generatedColumn, token] = match;
    if (
      !isAbsolute(path) ||
      !Number.isSafeInteger(+generatedLine) ||
      !Number.isSafeInteger(+generatedColumn)
    )
      return false;
    if (+generatedLine < 1 || +generatedColumn < 1) return false;
    try {
      if (!verified) {
        bundlePath = path;
        const bundle = readFileSync(bundlePath, 'utf8');
        // Metro emits this unique map URL in the same pre-Hermes JS bundle. A stale map or
        // warning from another bundle cannot be used to classify the current invocation.
        if (!bundle.trimEnd().endsWith(`//# sourceMappingURL=${basename(mapPath)}`)) return false;
        const map = readFileSync(mapPath, 'utf8');
        verified = {
          consumer: new Consumer(JSON.parse(map)),
          bundleSHA256: sha256(bundle),
          mapSHA256: sha256(map),
          bundleLines: bundle.split('\n'),
        };
      }
      if (
        path !== bundlePath ||
        !hasTokenAt(verified.bundleLines, +generatedLine, +generatedColumn - 1, token)
      )
        return false;
      const original = verified.consumer.originalPositionFor({
        line: +generatedLine,
        column: +generatedColumn - 1,
      });
      if (!original.source || !isAbsolute(original.source)) return false;
      const originalPath = realpathSync(original.source);
      const packageRelative = relative(graph.packageRoot, originalPath);
      // Report only physical installed pnpm package files, never workspace source or its path.
      if (
        isAbsolute(packageRelative) ||
        packageRelative === '..' ||
        packageRelative.startsWith('../') ||
        !packageRelative.includes('/node_modules/')
      )
        return false;
      let source = sources.get(originalPath);
      if (!source) {
        const owner = officialPnpmOwner(graph, originalPath);
        if (!owner) return false;
        const content = readFileSync(originalPath, 'utf8');
        source = { owner, content, lines: content.split('\n'), sha: sha256(content) };
        sources.set(originalPath, source);
      }
      if (verified.consumer.sourceContentFor(original.source, true) !== source.content)
        return false;
      const tokenMatchesOriginal = hasTokenAt(source.lines, original.line, original.column, token);
      const accepted = tokenMatchesOriginal;
      reportOrigin({
        ...source.owner,
        packageSource: `node_modules/.pnpm/${packageRelative}`,
        sourceLine: original.line,
        sourceColumn: original.column,
        sourceSHA256: source.sha,
        generatedLine: +generatedLine,
        generatedColumn: +generatedColumn,
        token,
        tokenMatchesOriginal,
        bundleSHA256: verified.bundleSHA256,
        mapSHA256: verified.mapSHA256,
        accepted,
      });
      return accepted;
    } catch {
      // Missing, invalid, stale, or unresolvable provenance remains a blocking warning.
      return false;
    }
  };
}

export function hermesWarningClassifier(repositoryRoot, mapPath, reportOrigin) {
  return createHermesWarningClassifier({
    mapPath,
    graph: readOfficialPnpmGraph(repositoryRoot),
    reportOrigin,
    Consumer: metroSourceMap(repositoryRoot).Consumer,
  });
}
