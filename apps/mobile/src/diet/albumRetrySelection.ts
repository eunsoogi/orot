import type {
  MealPhotoImportFailure,
  MealPhotoImportResult,
  MealPhotoNative,
} from './mealPhotoNative';

export interface AlbumRetryItem {
  readonly id: string;
  readonly position: number;
  readonly reason: MealPhotoImportFailure;
}

/** Screen-owned, memory-only authority for the exact failed picker providers. */
export class AlbumRetrySelection {
  private live = true;
  private running = false;

  private constructor(
    private readonly native: MealPhotoNative,
    private remaining: readonly AlbumRetryItem[],
  ) {}

  get items() {
    return this.remaining;
  }

  static from(
    native: MealPhotoNative,
    results: readonly MealPhotoImportResult[],
  ) {
    const items = results.flatMap((result, index) =>
      result.status === 'failed' && result.retryId
        ? [
            {
              id: result.retryId,
              position: result.position ?? index + 1,
              reason: result.reason,
            },
          ]
        : [],
    );
    return items.length ? new AlbumRetrySelection(native, items) : undefined;
  }

  async read(
    ids: readonly string[],
  ): Promise<{ results: MealPhotoImportResult[]; accepted: boolean }> {
    if (!this.live || this.running || !this.native.retryPickedPhotos)
      return { results: [], accepted: false };
    const requested = this.items.filter(item => ids.includes(item.id));
    if (!requested.length) return { results: [], accepted: false };
    this.running = true;
    try {
      const results = await this.native.retryPickedPhotos(
        requested.map(item => item.id),
      );
      if (results.length !== requested.length || !this.live)
        return { results, accepted: false };
      const byId = new Map(
        requested.map((item, index) => [item.id, results[index]!]),
      );
      this.remaining = this.items.flatMap(item => {
        const result = byId.get(item.id);
        if (!result) return [item];
        return result.status === 'stored'
          ? []
          : [{ ...item, reason: result.reason }];
      });
      return { results, accepted: true };
    } finally {
      this.running = false;
    }
  }

  /** Release only failed originals; the repository owns all successfully stored photos. */
  release() {
    if (!this.live) return;
    this.live = false;
    const ids = this.items.map(item => item.id);
    this.remaining = [];
    if (ids.length)
      this.native.releasePickedPhotos?.(ids).catch(() => undefined);
  }
}
