#pragma once

#include <dlfcn.h>
#include <limits.h>
#include <mach-o/dyld.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
    void *handle;
    const char *resolvedPath;
} LoadedImage;

static inline void *OwnedAddress(void *context, const char *name) {
#ifdef __cplusplus
    const auto *image = static_cast<const LoadedImage *>(context);
#else
    const LoadedImage *image = context;
#endif
    void *address = dlsym(image->handle, name);
    Dl_info metadata;
    char resolved[PATH_MAX];
    if (!address || !dladdr(address, &metadata) || !metadata.dli_fname ||
        !realpath(metadata.dli_fname, resolved) || strcmp(resolved, image->resolvedPath))
        return NULL;
    return address;
}

static inline bool OwnSymbol(void *context, const char *name) {
    return OwnedAddress(context, name) != NULL;
}

static inline void *AlreadyLinked(const char *directory, const char *leaf, char path[PATH_MAX]) {
    char requested[PATH_MAX], actual[PATH_MAX];
    const int n = snprintf(requested, sizeof requested, "%s/%s", directory, leaf);
    if (n <= 0 || (size_t)n >= sizeof requested || !realpath(requested, actual) ||
        strcmp(actual, requested))
        return NULL;
    memcpy(path, actual, strlen(actual) + 1);
    // RTLD_NOLOAD must not initialize a framework or resolve an alternate location.
    return dlopen(actual, RTLD_NOLOAD | RTLD_NOW | RTLD_LOCAL | RTLD_FIRST);
}

static inline void *OpenStandaloneLoadedImage(char runtimePath[PATH_MAX]) {
    // Reuse the existing image-owner witness, but derive the bundle from the current
    // executable so proof callers cannot select a different framework directory.
    char executable[PATH_MAX], canonical[PATH_MAX], frameworks[PATH_MAX];
    uint32_t capacity = sizeof executable;
    if (_NSGetExecutablePath(executable, &capacity) || !realpath(executable, canonical))
        return NULL;
    char *leaf = strrchr(canonical, '/');
    if (!leaf)
        return NULL;
    *leaf = '\0';
    const char *bundle = strrchr(canonical, '/');
    if (!bundle || strcmp(bundle, "/Orot.app"))
        return NULL;
    const int n = snprintf(frameworks, sizeof frameworks, "%s/Frameworks", canonical);
    if (n <= 0 || (size_t)n >= sizeof frameworks)
        return NULL;

    // Staging must pin the actual companion-free dylib bytes. This check establishes
    // only that the required addresses are owned by the expected in-bundle image.
    return AlreadyLinked(frameworks, "OrotLiteRTLM.framework/OrotLiteRTLM", runtimePath);
}
