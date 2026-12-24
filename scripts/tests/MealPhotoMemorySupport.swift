import CoreGraphics
import Darwin
import Foundation
import ImageIO
@testable import NativeSwiftRegressions
import UniformTypeIdentifiers
import XCTest

/// Synthetic photos and measurements shared by the meal photo memory tests.
enum MealPhotoMemorySupport {
    static func megabytes(_ bytes: UInt64) -> UInt64 {
        bytes / 1_048_576
    }

    /// Noise compresses badly, so the file is as large as a detailed camera photo.
    static func noisyJPEG(width: Int, height: Int) throws -> Data {
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        var seed: UInt32 = 1
        for index in pixels.indices {
            seed = seed &* 1_664_525 &+ 1_013_904_223
            pixels[index] = UInt8(96 + (seed >> 24) % 64)
        }
        let context = try XCTUnwrap(CGContext(
            data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue,
        ))
        let output = NSMutableData()
        let destination = try XCTUnwrap(CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil))
        try CGImageDestinationAddImage(destination, XCTUnwrap(context.makeImage()), [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
        XCTAssertTrue(CGImageDestinationFinalize(destination))
        XCTAssertLessThan(output.length, MealPhotoProcessor.maxSourceBytes)
        return output as Data
    }
}

/// Highest physical footprint of this process, the value iOS limits, sampled every 2 ms.
final class FootprintSampler {
    private let lock = NSLock()
    private var peak: UInt64 = 0
    private var running = true
    private let stopped = DispatchSemaphore(value: 0)

    init() {
        Thread.detachNewThread { [self] in
            while lock.withLock({ running }) {
                let now = Self.footprint()
                lock.withLock { peak = max(peak, now) }
                usleep(2000)
            }
            stopped.signal()
        }
    }

    func finish() -> UInt64 {
        lock.withLock { running = false }
        stopped.wait()
        return peak
    }

    private static func footprint() -> UInt64 {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
        let status = withUnsafeMutablePointer(to: &info) { pointer in
            pointer.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        return status == KERN_SUCCESS ? info.phys_footprint : 0
    }
}
