#pragma once
#import <Foundation/Foundation.h>

// Only the app's native lifecycle can mark a new protected startup generation.
FOUNDATION_EXPORT void OrotSetCanonicalStartupProtected(BOOL available);
