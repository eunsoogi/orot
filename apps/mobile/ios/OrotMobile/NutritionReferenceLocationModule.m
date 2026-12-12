#import <React/RCTBridgeModule.h>

@interface NutritionReferenceLocationModule : NSObject <RCTBridgeModule>
@end

@implementation NutritionReferenceLocationModule

RCT_EXPORT_MODULE(NutritionReferenceLocationModule)

+ (BOOL)requiresMainQueueSetup {
    return NO;
}

// Resolve the packaged resource, including in builds that load JavaScript from Metro.
RCT_EXPORT_METHOD(directory : (RCTPromiseResolveBlock)resolve reject : (RCTPromiseRejectBlock)
                      reject) {
    NSURL *url = [NSBundle.mainBundle URLForResource:@"nutrition-reference"
                                       withExtension:@"sqlite"];
    if (url == nil) {
        reject(@"nutrition_reference_missing", @"The app has no bundled nutrition database.", nil);
        return;
    }
    resolve(url.URLByDeletingLastPathComponent.path);
}

@end
