// Exercise Metro's dynamic imports in the Jest module registry.
jest.mock('../useSavedMemories', () =>
  require('../../../test-support/loadLocalEntryPoint').loadLocalEntryPoint(
    'src/memory/useSavedMemories',
    { timers: true },
  ),
);
export {};
