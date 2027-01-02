test('compiler helpers require the explicit opt-in environment rather than falling back to host loading', () => {
  expect(() =>
    jest.isolateModules(() => require('../nativeTypeScript')),
  ).toThrow('Native TypeScript tests must use nativeTypeScriptEnvironment.');
});
