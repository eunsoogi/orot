declare const __dirname: string;

// Keep the compiler used by Jest's RN preset compatible with the running Jest owner.
export function transformLocalEntryPoint(filename: string): string {
  const { readFileSync } = require('node:fs');
  const { resolve } = require('node:path');
  const {
    resolveJestBabelOwner,
  } = require('../../../scripts/jest/jest-babel-owner.cjs');
  const { transformRequire } = resolveJestBabelOwner(resolve(__dirname, '..'));
  const { transformSync } = transformRequire('@babel/core');
  // The dedicated test-only package declares the matching official Babel 7 plugin
  // for the RN preset. The app-wide Babel 8 dependency remains independent.
  const dynamicImport = transformRequire.resolve(
    '@babel/plugin-transform-dynamic-import-rn',
  );
  const transformed = transformSync(readFileSync(filename, 'utf8'), {
    filename,
    babelrc: false,
    configFile: false,
    presets: [transformRequire.resolve('@react-native/babel-preset')],
    plugins: [dynamicImport],
  });
  return transformed.code;
}

// Run Metro's lazy local entry points in Jest's CommonJS runtime.
export function loadLocalEntryPoint<T>(
  path: string,
  options: { timers?: boolean } = {},
): T {
  const { dirname, resolve } = require('node:path');
  const { runInNewContext } = require('node:vm');
  const resolveModule = (
    require as NodeRequire & {
      resolve(name: string, options?: { paths: string[] }): string;
    }
  ).resolve;
  const filename = resolveModule(resolve(__dirname, '..', path));
  const module = { exports: {} };
  runInNewContext(transformLocalEntryPoint(filename), {
    module,
    exports: module.exports,
    ...(options.timers ? { setTimeout, clearTimeout } : {}),
    require: (name: string) =>
      require(name.startsWith('.') ? resolve(dirname(filename), name) : name),
  });
  return module.exports as T;
}
