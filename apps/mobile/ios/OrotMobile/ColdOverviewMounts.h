#import <Foundation/Foundation.h>

/// Calls `mounted` on the main thread each time React has placed views on the screen, until the
/// returned object is released. `factory` is the app's RCTReactNativeFactory after it started.
FOUNDATION_EXPORT NSObject *_Nullable OrotObserveColdOverviewMounts(
    NSObject *_Nonnull factory, dispatch_block_t _Nonnull mounted);
