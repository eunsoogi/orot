#include "OrotCanonicalRetirement.hpp"
#include <atomic>
#include <cassert>
#include <thread>

using opsqlite::OrotCanonicalRetirement;

int main() {
    OrotCanonicalRetirement owner;
    int retired = 0;
    auto dropped = owner.subscribe([] { assert(false); });
    dropped.reset();
    auto subscription = owner.subscribe([&] {
        assert(!owner.isLive());
        ++retired;
    });
    assert(subscription && owner.isLive());
    owner.retire();
    owner.retire();
    assert(retired == 1);
    assert(!owner.subscribe([] { assert(false); }));

    // Both orderings must fail closed: registration either observes the close
    // exactly once or sees the retired owner and receives no subscription.
    for (int iteration = 0; iteration < 500; ++iteration) {
        OrotCanonicalRetirement racing;
        std::atomic<bool> start = false;
        int notices = 0;
        std::thread closer([&] {
            while (!start.load())
                std::this_thread::yield();
            racing.retire();
        });
        start.store(true);
        auto observed = racing.subscribe([&] { ++notices; });
        closer.join();
        assert(!racing.isLive());
        assert(notices == (observed ? 1 : 0));
    }
}
