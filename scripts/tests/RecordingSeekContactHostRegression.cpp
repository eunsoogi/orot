#include "../../apps/mobile/ios/OrotMobile/RecordingSeekContact.h"
#include "../../apps/mobile/ios/OrotMobile/AppSliderRange.h"

#include <cassert>
#include <iostream>

static void rawContactAndClock() {
    RecordingSeekContact seek;
    assert(seek.start(45, 20, true, 40));
    assert(seek.active());
    assert(!seek.start(48, 20, false, 40));
    assert(seek.classify(48, 24) == RecordingSeekContact::Direction::pending);
    assert(!seek.preview(48, 10, 110, 1000));
    assert(seek.classify(65, 20) == RecordingSeekContact::Direction::scrub);
    assert(seek.preview(65, 10, 110, 1000) == 500);
    // Once the horizontal motion owns the scrub, a later vertical change
    // does not hand it off to a different playback source.
    assert(seek.classify(65, 55) == RecordingSeekContact::Direction::scrub);
    seek.cancel();
    assert(!seek.active());
    assert(!seek.preview(65, 10, 110, 1000));
}

static void scrollAndStationaryThumb() {
    RecordingSeekContact seek;
    assert(seek.start(40, 20, true, 40));
    assert(!seek.preview(40, 10, 110, 1000));
    assert(seek.classify(42, 32) == RecordingSeekContact::Direction::scroll);
    assert(!seek.preview(100, 10, 110, 1000));
    seek.cancel();

    assert(seek.start(30, 20, false, 40));
    assert(seek.classify(30, 20) == RecordingSeekContact::Direction::pending);
    assert(seek.preview(30, 10, 110, 1000) == 200);
    // The same track tap in RTL uses the two actual reversed centers.
    assert(seek.preview(30, 110, 10, 1000) == 800);
    assert(seek.preview(-5, 10, 110, 1000) == 0);
    assert(seek.preview(150, 10, 110, 1000) == 1000);
    seek.cancel();
}

static void changedRangeAndNewContact() {
    RecordingSeekContact seek;
    assert(seek.start(40, 20, true, 40));
    assert(seek.classify(60, 20) == RecordingSeekContact::Direction::scrub);
    seek.rangeChanged();
    assert(!seek.preview(60, 10, 110, 2000));
    seek.cancel();
    seek.cancel();

    assert(seek.start(60, 20, false, 40));
    assert(seek.preview(60, 10, 110, 2000) == 1000);
    assert(!seek.preview(60, 10, 10, 2000));
    assert(!seek.preview(60, 10, 110, 0));
    seek.cancel();
}

static void continuousRange() {
    AppSliderRange range(10, 60, 10);
    assert(range.usable());
    assert(range.quantize(14) == 10);
    assert(range.quantize(15) == 20);
    assert(range.quantize(29) == 30);
    assert(range.quantize(99) == 60);
    assert(range.quantize(-1) == 10);
    AppSliderRange signedRange(-3, 3, 0.5);
    assert(signedRange.quantize(-2.8) == -3);
    assert(signedRange.quantize(-2.7) == -2.5);
    AppSliderRange recording(0, 60000, 0);
    assert(recording.quantize(1234.25) == 1234.25);
    AppSliderRange empty(3, 1, 0.5);
    assert(!empty.usable());
}

int main() {
    rawContactAndClock();
    scrollAndStationaryThumb();
    changedRangeAndNewContact();
    continuousRange();
    std::cout << "Recording seek contact controls passed\n";
}
