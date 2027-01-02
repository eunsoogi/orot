#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// First-party native drawing state for the existing in-memory cold-Overview
/// observation. The consumer immediately hashes these transient display-only
/// descriptors; nothing in this snapshot is persisted or sent.
@protocol OrotColdOverviewDrawingSource <NSObject>
- (NSDictionary<NSString *, NSArray *> *)coldOverviewDrawingSnapshot;
@end

NS_ASSUME_NONNULL_END
