#pragma once
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

// Native only. The originating module registry selects the existing driver
// instance, and only a completed canonical bootstrap can supply this owner.
@interface OrotCanonicalEncounterStore : NSObject
- (nullable instancetype)initWithModuleRegistry:(id)moduleRegistry;
@property(nonatomic, readonly, getter=isOpen) BOOL open;
- (BOOL)withSource:(NSString *)source
            offset:(NSInteger)offset
           inspect:(BOOL(NS_NOESCAPE ^)(NSDictionary<NSString *, id> *))inspect
    NS_SWIFT_NAME(withPage(source:offset:inspect:));
@end

NS_ASSUME_NONNULL_END
