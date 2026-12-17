/** Vendor-specific selectors on the shared Decisions bridge. */
export interface CatalogDecisionsNativeMethods {
  postGeminiCalendar?(
    body: string,
    apiKey: string,
    requestId: string,
  ): Promise<string>;
  postGeminiMealPhotos?(
    body: string,
    apiKey: string,
    requestId: string,
  ): Promise<string>;
}
