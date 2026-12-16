export function mealPromptMocks() {
  return {
    chooseAddPhotoSource: jest.fn(async () => 'album'),
    askForAnotherShot: jest.fn(async () => false),
    explainCameraDenied: jest.fn(async () => false),
    confirmMealDeletion: jest.fn(async () => true),
  };
}
