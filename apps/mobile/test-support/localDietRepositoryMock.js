/* global jest */

// Host app tests do not have the iOS SQLCipher bridge. The Diet integration
// tests supply a real migrated SQLite repository via DietRepositoryContext.
jest.mock('../src/diet/localDietRepository', () => {
  const repository = {
    recover: async () => undefined,
    photoFiles: async () => ({}),
    loadDay: async () => ({ meals: [], hasAnyMeal: false, datesWithMeals: [] }),
  };
  return { openLocalDietRepository: () => repository };
});
