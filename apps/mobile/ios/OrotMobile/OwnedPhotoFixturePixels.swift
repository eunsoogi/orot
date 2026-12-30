#if OROT_TESTS && targetEnvironment(simulator)
    import CoreGraphics
    import Foundation
    import ImageIO

    /// Verify the actual transformed JPEG pixels, not the asset's caller-supplied name.
    enum OwnedPhotoFixturePixels {
        static func center(_ part: [String: String]) -> [UInt8]? {
            let prefix = "data:image/jpeg;base64,"
            guard part["type"] == "input_image",
                  let uri = part["image_url"], uri.hasPrefix(prefix),
                  let bytes = Data(base64Encoded: String(uri.dropFirst(prefix.count))),
                  let source = CGImageSourceCreateWithData(bytes as CFData, nil),
                  let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
                  let center = image.cropping(to: CGRect(x: image.width / 2, y: image.height / 2, width: 1, height: 1)),
                  let pixel = CGContext(data: nil, width: 1, height: 1, bitsPerComponent: 8,
                                        bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(),
                                        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue),
                  let channels = pixel.data?.assumingMemoryBound(to: UInt8.self) else { return nil }
            pixel.draw(center, in: CGRect(x: 0, y: 0, width: 1, height: 1))
            return Array(UnsafeBufferPointer(start: channels, count: 3))
        }
    }
#endif
