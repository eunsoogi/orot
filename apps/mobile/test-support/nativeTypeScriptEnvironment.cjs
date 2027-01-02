'use strict';

// Keep the normal React Native environment (or the existing test-map environment)
// unchanged; only the suites using the real host compiler opt into this extension.
const BaseEnvironment = process.env.OROT_MOBILE_TEST_MAP_DIR
  ? require('../../../scripts/jest/test-map-environment.cjs')
  : require('@react-native/jest-preset/jest/react-native-env.js');

module.exports = class NativeTypeScriptEnvironment extends BaseEnvironment {
  async setup() {
    // Node imports exactly the two published compiler entry points. The Jest
    // runtime continues to own every app module, mock and transformation.
    const [ast, native] = await Promise.all([
      import('@typescript/native/ast'),
      import('@typescript/native/sync'),
    ]);
    await super.setup();
    this.global.__OROT_NATIVE_TYPESCRIPT__ = Object.freeze({ ast, native });
  }

  async teardown() {
    delete this.global.__OROT_NATIVE_TYPESCRIPT__;
    await super.teardown();
  }
};
