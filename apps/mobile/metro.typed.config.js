const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const ordinaryConfig = require('./metro.config');
const rn = createRequire(require.resolve('react-native/package.json'));
const cli = createRequire(
  rn.resolve('@react-native/community-cli-plugin/package.json'),
);
const baseJSBundle = cli(
  'metro/private/DeltaBundler/Serializers/baseJSBundle',
).default;
const bundleToString = cli('metro/private/lib/bundleToString').default;

const entry = resolve(__dirname, 'typedGraphMain.js');

function serializeTypedGraph(entryPoint, preModules, graph, options) {
  if (
    cli('metro/package.json').version !== '0.87.1' ||
    entryPoint !== entry ||
    !graph.dependencies.has(entry) ||
    options.dev ||
    options.modulesOnly ||
    options.includeAsyncPaths ||
    options.inlineSourceMap ||
    options.sourceMapUrl ||
    !options.runModule
  ) {
    throw new Error(
      'Typed Graph requires a complete pinned production Metro bundle',
    );
  }
  const { code } = bundleToString(
    baseJSBundle(entryPoint, preModules, graph, {
      ...options,
      runModule: false,
    }),
  );
  const required = options.runBeforeMainModule.filter(path =>
    graph.dependencies.has(path),
  );
  const ids = [...required, entry].map(options.createModuleId);
  if (!ids.every(id => Number.isSafeInteger(id) && id >= 0)) {
    throw new Error(
      'Typed Graph module IDs must be stable nonnegative integers',
    );
  }
  const requireKey = JSON.stringify(`${options.globalPrefix ?? ''}__r`);
  // This is the normal one Metro graph, not a second Graph/Keychain bundle.
  // Its final completion value goes straight to the authenticated native loader.
  // Capture the loader before running any modules, rather than publishing a setter.
  return `${code}\n(function(requireModule) {\n${ids
    .slice(0, -1)
    .map(id => `requireModule(${id});`)
    .join(
      '\n',
    )}\nreturn requireModule(${ids.at(-1)}).initializeTypedApp();\n})(globalThis[${requireKey}]);\n/* orot-typed-graph-single-realm-v1 */\n`;
}

module.exports = {
  ...ordinaryConfig,
  serializer: {
    ...ordinaryConfig.serializer,
    customSerializer: serializeTypedGraph,
  },
};
