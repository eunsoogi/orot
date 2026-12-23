const resolveModule = (
  require as NodeRequire & {
    resolve(name: string, options?: { paths: string[] }): string;
  }
).resolve;

/** Metro resolves `import()` lazily and Jest leaves it alone, so a loader that
 * opens its storage that way cannot run on the host as it is. Compile the one
 * production module with ordinary requires and keep every dependency, and
 * every mock of a dependency, as Jest resolves it.
 *
 * Call it from a `jest.mock` factory with a path below `src`. */
export function loadWithDynamicImports(modulePath: string) {
  const { readFileSync } = require('node:fs');
  const { dirname, resolve } = require('node:path');
  const { runInNewContext } = require('node:vm');
  const { transformSync } = require('@babel/core');
  const filename = resolveModule(resolve(__dirname, '../src', modulePath));
  const { code } = transformSync(readFileSync(filename, 'utf8'), {
    filename,
    babelrc: false,
    configFile: false,
    presets: [resolveModule('@react-native/babel-preset')],
    plugins: [
      resolveModule('@babel/plugin-transform-dynamic-import', {
        paths: [resolveModule('@babel/preset-env')],
      }),
    ],
  });
  const module = { exports: {} };
  runInNewContext(code, {
    module,
    exports: module.exports,
    require: (name: string) =>
      require(name.startsWith('.') ? resolve(dirname(filename), name) : name),
  });
  return module.exports;
}
