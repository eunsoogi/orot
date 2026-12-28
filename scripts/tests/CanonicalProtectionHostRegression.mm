// Runs the shipping file check through Mac Catalyst, where the iOS branch is compiled.
// Foundation answers are scripted, so the result does not depend on this Mac's volume.
#import <Foundation/Foundation.h>
#import <objc/runtime.h>
#include <TargetConditionals.h>
#ifdef OROT_HOST_AS_SIMULATOR
// Catalyst reports a device. Select the Simulator branch for this process only.
#undef TARGET_OS_SIMULATOR
#define TARGET_OS_SIMULATOR 1
#endif
#include "CanonicalStartupFile.h"
#include <cstdio>
#include <cstdlib>

namespace {
#if defined(OROT_TESTS) && defined(OROT_HOST_AS_SIMULATOR)
constexpr bool testSimulator = true;
#else
constexpr bool testSimulator = false;
#endif

// What Foundation reports for one file set. The attribute dictionary omits the
// protection key, as it does on Simulator, so the check relies on URL metadata.
struct Volume {
    id capability;
    NSString *initial;
    bool stores;
    bool capabilityFails = false;
    bool gradeFails = false;
    const char *weakSuffix = nullptr;
} volume;
NSMutableDictionary<NSString *, NSString *> *grades;
int refusals = 0;

void check(bool condition, const char *name) {
    if (condition) {
        std::printf("PASS: %s\n", name);
        return;
    }
    std::fprintf(stderr, "FAIL: %s\n", name);
    std::exit(EXIT_FAILURE);
}

bool enforces(NSString *path) {
    return volume.stores && !(volume.weakSuffix && [path hasSuffix:@(volume.weakSuffix)]);
}

template <typename Block> void replaceMethod(Class owner, SEL name, Block block) {
    Method method = class_getInstanceMethod(owner, name);
    check(method != nullptr, sel_getName(name));
    method_setImplementation(method, imp_implementationWithBlock(block));
}

void scriptFoundation() {
    replaceMethod(NSFileManager.class, @selector(attributesOfItemAtPath:error:),
                  ^NSDictionary *(NSFileManager *, NSString *, NSError **) {
                    return @{};
                  });
    replaceMethod(NSFileManager.class, @selector(setAttributes:ofItemAtPath:error:),
                  ^BOOL(NSFileManager *, NSDictionary *, NSString *path, NSError **) {
                    if (enforces(path))
                        grades[path] = NSURLFileProtectionComplete;
                    return YES;
                  });
    replaceMethod(NSURL.class, @selector(setResourceValue:forKey:error:),
                  ^BOOL(NSURL *url, id value, NSURLResourceKey, NSError **) {
                    if (enforces(url.path))
                        grades[url.path] = value;
                    return YES;
                  });
    replaceMethod(NSURL.class, @selector(getResourceValue:forKey:error:),
                  ^BOOL(NSURL *url, id __autoreleasing *value, NSURLResourceKey key,
                        NSError *__autoreleasing *error) {
                    const bool capability =
                        [key isEqualToString:NSURLVolumeSupportsFileProtectionKey];
                    if (capability ? volume.capabilityFails : volume.gradeFails) {
                        if (error)
                            *error = [NSError errorWithDomain:NSCocoaErrorDomain
                                                         code:NSFileReadUnknownError
                                                     userInfo:nil];
                        return NO;
                    }
                    *value = capability ? volume.capability : grades[url.path] ?: volume.initial;
                    return YES;
                  });
}

// Returns whether startup would continue to SQLite. The file must be untouched either way.
bool opens(const std::string &path, Volume next) {
    volume = next;
    grades = [NSMutableDictionary dictionary];
    const auto before = orot::startup::regularFile(path);
    NSData *bytes = [NSData dataWithContentsOfFile:@(path.c_str())];
    bool opened = false;
    try {
        opened = orot::startup::protectPendingFiles(path) == *before;
    } catch (const std::exception &) {
        ++refusals;
    }
    check(orot::startup::regularFile(path) == before &&
              [bytes isEqual:[NSData dataWithContentsOfFile:@(path.c_str())]],
          "the saved file keeps its identity and bytes");
    return opened;
}
} // namespace

int main(int argc, char **argv) {
    @autoreleasepool {
        if (argc != 2)
            return EXIT_FAILURE;
        const std::string path = std::string(argv[1]) + "/orot-secure.db";
        for (const char *suffix : {"", "-wal"})
            check([@"synthetic" writeToFile:@((path + suffix).c_str())
                                 atomically:NO
                                   encoding:NSUTF8StringEncoding
                                      error:nil],
                  "synthetic file written");
        scriptFoundation();
        NSString *volumeDefault = NSURLFileProtectionCompleteUntilFirstUserAuthentication;

        check(opens(path, { @YES, NSURLFileProtectionComplete, true }), "complete files open");
        check(opens(path, { @YES, volumeDefault, true }), "a repaired grade opens");
        check(!opens(path, { @YES, volumeDefault, false }),
              "a supported volume that does not keep complete protection is refused");
        check(!opens(path, { @YES, volumeDefault, true, false, false, "-wal" }),
              "an unconfirmed companion file is refused");
        check(!opens(path, {nil, volumeDefault, false}), "an unknown capability is refused");
        check(!opens(path, { @NO, volumeDefault, false, true }), "a failed capability is refused");
        check(!opens(path, { @NO, volumeDefault, false, false, true }),
              "a failed grade is refused");
        check(!opens(path, { @NO, NSURLFileProtectionNone, false }), "no protection is refused");
        check(!opens(path, { @NO, nil, false }), "a missing grade is refused");
        // The hosted condition: writes succeed, the grade stays at the default and
        // the volume says it has no file protection.
        check(opens(path, { @NO, volumeDefault, false }) == testSimulator,
              testSimulator ? "the test Simulator opens on a volume without file protection"
                            : "other builds refuse a volume without file protection");
        check(refusals == (testSimulator ? 7 : 8), "every refusal came from the shipping check");
    }
}
