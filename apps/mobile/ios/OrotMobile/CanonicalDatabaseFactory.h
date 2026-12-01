#pragma once
#import <Foundation/Foundation.h>

// Only the app's native lifecycle can mark a new protected startup generation.
FOUNDATION_EXPORT void OrotSetCanonicalStartupProtected(BOOL available);

// Only the synthetic Simulator probe calls this before JS opens local storage.
FOUNDATION_EXPORT BOOL OrotCreateSelectedEncounterFixtureFile(NSString *folder, NSString *key);
