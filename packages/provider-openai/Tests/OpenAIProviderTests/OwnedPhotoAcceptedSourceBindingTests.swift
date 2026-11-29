import CoreGraphics
import Foundation
import ImageIO
@testable import OpenAIProvider
import UniformTypeIdentifiers
import XCTest

final class OwnedPhotoAcceptedSourceBindingTests: XCTestCase {
    private let reply = "photo-reply:0123456789abcdef0123456789abcdef"
    private let account = "synthetic"
    private let model = "gpt-6.2-sol"

    func testNativeOrderedSelectionCompositionWithRealDecoderAndExactConsumedEcho() throws {
        let images = try [jpeg(10), jpeg(80), jpeg(190)]
        let tracker = selection()
        let tokens = try XCTUnwrap(tracker.capture(images))
        XCTAssertEqual(Set(tokens).count, 3)
        XCTAssertNil(tracker.capture(images))
        let gate = PhotoTerminalReceiptGate()
        let bridge = NSObject()
        let owner = PhotoTerminalReceiptGate.Owner { true }
        let retained = [images[0], images[2]]
        let binding = try XCTUnwrap(tracker.bind(tokens: [tokens[0], tokens[2]], request: decode(retained),
                                                 reply: reply, account: account, owner: owner))
        XCTAssertNil(try tracker.bind(tokens: tokens, request: decode(images),
                                      reply: reply, account: account, owner: owner))
        XCTAssertTrue(gate.bind(request: reply, account: account, emitter: bridge, owner: owner))
        let receipt = try XCTUnwrap(gate.offer(request: reply, emitter: bridge, owner: owner))
        XCTAssertNil(gate.consumeDelivery(request: reply, receipt: receipt, emitter: NSObject()))
        let echo = try XCTUnwrap(gate.consumeDelivery(request: reply, receipt: receipt, emitter: bridge))
        let identity = try XCTUnwrap(binding.accept(echo))
        XCTAssertEqual(identity.reply, reply)
        XCTAssertTrue(identity.matchesBorrowedBytes(retained))
        XCTAssertFalse(identity.matchesBorrowedBytes(Array(retained.reversed())))
        XCTAssertFalse(identity.matchesBorrowedBytes(images))
        XCTAssertNil(binding.accept(echo))
        XCTAssertFalse(gate.consume(request: reply, receipt: receipt, emitter: bridge))
    }

    func testEqualPixelsCannotSubstituteAnotherPickerOrDuplicateSelectionToken() throws {
        let same = try jpeg(60)
        let first = selection(), second = selection()
        let tokens = try XCTUnwrap(first.capture([same, same]))
        let foreign = try XCTUnwrap(second.capture([same]))
        let owner = PhotoTerminalReceiptGate.Owner { true }
        let request = try decode([same, same])
        XCTAssertNil(first.bind(tokens: [tokens[0], foreign[0]], request: request,
                                reply: reply, account: account, owner: owner))
        XCTAssertNil(first.bind(tokens: [tokens[0], tokens[0]], request: request,
                                reply: reply, account: account, owner: owner))
        XCTAssertNil(first.bind(tokens: Array(tokens.reversed()), request: request,
                                reply: reply, account: account, owner: owner))
        XCTAssertNotNil(first.bind(tokens: tokens, request: request, reply: reply, account: account, owner: owner))
    }

    func testTypedEchoDoesNotGrantRetentionAndRetiredSelectionCannotRevive() throws {
        let raw = try jpeg(80)
        let request = try decode([raw])
        var enrolled = false
        let original = selection { enrolled }
        XCTAssertNil(original.capture([raw]))
        let gate = PhotoTerminalReceiptGate()
        let bridge = NSObject()
        let owner = PhotoTerminalReceiptGate.Owner { true }
        XCTAssertTrue(gate.bind(request: reply, account: account, emitter: bridge, owner: owner))
        let receipt = try XCTUnwrap(gate.offer(request: reply, emitter: bridge, owner: owner))
        let echo = try XCTUnwrap(gate.consumeDelivery(request: reply, receipt: receipt, emitter: bridge))
        // A later Settings approval cannot build the binding for the old operation.
        enrolled = true
        XCTAssertNil(original.capture([raw]))

        let fresh = selection { enrolled }
        let tokens = try XCTUnwrap(fresh.capture([raw]))
        let differentOwner = PhotoTerminalReceiptGate.Owner { true }
        let binding = try XCTUnwrap(fresh.bind(tokens: tokens, request: request, reply: reply,
                                               account: account, owner: differentOwner))
        XCTAssertNil(binding.accept(echo))

        let late = selection { enrolled }
        let lateTokens = try XCTUnwrap(late.capture([raw]))
        XCTAssertNil(late.bind(tokens: lateTokens, request: request, reply: reply, account: account, owner: owner))

        let retired = selection { enrolled }
        let retiredTokens = try XCTUnwrap(retired.capture([raw]))
        let retiredOwner = PhotoTerminalReceiptGate.Owner { true }
        let prebound = try XCTUnwrap(retired.bind(tokens: retiredTokens, request: request, reply: reply,
                                                  account: account, owner: retiredOwner))
        XCTAssertTrue(gate.bind(request: reply, account: account, emitter: bridge, owner: retiredOwner))
        let currentReceipt = try XCTUnwrap(gate.offer(request: reply, emitter: bridge, owner: retiredOwner))
        let currentEcho = try XCTUnwrap(gate.consumeDelivery(request: reply, receipt: currentReceipt, emitter: bridge))
        enrolled = false
        retired.retire()
        enrolled = true
        XCTAssertNil(prebound.accept(currentEcho))
    }

    func testStockTextWrongBytesAndOversizedGroupCannotBind() throws {
        let originalJPEG = try jpeg(20)
        let changed = try jpeg(210)
        let owner = PhotoTerminalReceiptGate.Owner { true }
        let first = selection()
        let tokens = try XCTUnwrap(first.capture([originalJPEG]))
        XCTAssertNil(try first.bind(tokens: tokens, request: decode([changed]), reply: reply, account: account, owner: owner))
        let second = selection()
        let secondTokens = try XCTUnwrap(second.capture([originalJPEG]))
        let text = try ChatGPTResponsesRequestDecoder.decode([
            "model": model, "messages": [["role": "user", "content": "Synthetic"]],
        ])
        XCTAssertNil(second.bind(tokens: secondTokens, request: text, reply: reply, account: account, owner: owner))
        XCTAssertNil(selection().capture(Array(repeating: originalJPEG, count: 4)))
    }

    func testCustodyCallsTrustedWriterOnceWithExactDecodedBytesAndErasesAccessOnRetirement() throws {
        let photos = try [jpeg(40), jpeg(130)]
        let (custody, identity) = try decodedCustody(photos)
        let path = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: path, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: path) }
        custody.writeOnce(identity) { exact, images, current in
            XCTAssertTrue(current())
            XCTAssertEqual(exact.reply, identity.reply)
            let normalized = images.map { Data($0) }
            XCTAssertTrue(exact.matchesBorrowedBytes(normalized))
            for (ordinal, data) in normalized.enumerated() {
                XCTAssertTrue(current())
                do {
                    try data.write(to: path.appendingPathComponent(String(ordinal)), options: .withoutOverwriting)
                } catch {
                    XCTFail("Synthetic protected writer fixture could not create its file")
                }
            }
        }
        custody.writeOnce(identity) { _, _, _ in XCTFail("Replay reached the file writer") }
        let read = try photos.indices.map { try Data(contentsOf: path.appendingPathComponent(String($0))) }
        XCTAssertEqual(read, photos)

        let (retired, beforeStop) = try decodedCustody(photos)
        retired.retire()
        retired.writeOnce(beforeStop) { _, _, _ in XCTFail("Retired bytes reached the file writer") }
    }

    func testRetirementDoesNotBlockOnInFlightWriterAndRevokesCommitBeforeBorrowReturns() throws {
        let (custody, identity) = try decodedCustody([jpeg(45)])
        let entered = DispatchSemaphore(value: 0), retired = DispatchSemaphore(value: 0)
        let finished = DispatchSemaphore(value: 0)
        DispatchQueue.global().async {
            custody.writeOnce(identity) { _, bytes, current in
                XCTAssertTrue(current())
                XCTAssertEqual(bytes.count, 1)
                entered.signal()
                XCTAssertEqual(retired.wait(timeout: .now() + 2), .success)
                XCTAssertFalse(current())
            }
            finished.signal()
        }
        XCTAssertEqual(entered.wait(timeout: .now() + 2), .success)
        custody.retire()
        retired.signal()
        XCTAssertEqual(finished.wait(timeout: .now() + 2), .success)
        custody.writeOnce(identity) { _, _, _ in XCTFail("Retired custody revived") }
    }

    private func decodedCustody(_ photos: [Data]) throws -> (DecodedPhotoCustody, OwnedPhotoAcceptedSourceBinding.ByteIdentity) {
        let source = selection()
        let tokens = try XCTUnwrap(source.capture(photos))
        let owner = PhotoTerminalReceiptGate.Owner { true }, emitter = NSObject()
        let request = try decode(photos)
        let gate = PhotoTerminalReceiptGate()
        XCTAssertTrue(gate.bind(request: reply, account: account, emitter: emitter, owner: owner))
        let binding = try XCTUnwrap(source.bind(tokens: tokens, request: request, reply: reply, account: account, owner: owner))
        XCTAssertNil(binding.stageDecoded(request, expires: 0))
        let deadline = DispatchTime.now().uptimeNanoseconds + 3_000_000_000
        let staged = try XCTUnwrap(binding.stageDecoded(request, expires: deadline))
        XCTAssertNil(binding.stageDecoded(request, expires: deadline))
        let receipt = try XCTUnwrap(gate.offer(request: reply, emitter: emitter, owner: owner))
        let delivery = try XCTUnwrap(gate.consumeDelivery(request: reply, receipt: receipt, emitter: emitter))
        let identity = try XCTUnwrap(binding.accept(delivery))
        return (staged, identity)
    }

    private func selection(current: @escaping () -> Bool = { true }) -> OwnedPhotoAcceptedSourceBinding.Selection {
        .init(enrollment: .init(account: account, model: model, current: current), routeCurrent: { true })
    }

    private func decode(_ images: [Data]) throws -> ChatGPTResponsesRequest {
        var photo: [String: Any] = ["text": "Synthetic"]
        if images.count == 1 {
            photo["jpegBase64"] = images[0].base64EncodedString()
        } else {
            photo["jpegBase64s"] = images.map { $0.base64EncodedString() }
        }
        return try ChatGPTResponsesRequestDecoder.decode(["model": model, "directPhoto": photo], allowDirectPhoto: true)
    }

    private func jpeg(_ value: UInt8) throws -> Data {
        let data = CFDataCreate(nil, [value, value, value, 255], 4)!
        let provider = try XCTUnwrap(CGDataProvider(data: data))
        let image = try XCTUnwrap(CGImage(width: 1, height: 1, bitsPerComponent: 8, bitsPerPixel: 32,
                                          bytesPerRow: 4, space: CGColorSpaceCreateDeviceRGB(),
                                          bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipLast.rawValue),
                                          provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent))
        let output = NSMutableData()
        let destination = try XCTUnwrap(CGImageDestinationCreateWithData(output, UTType.jpeg.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(destination, image, nil)
        XCTAssertTrue(CGImageDestinationFinalize(destination))
        return output as Data
    }
}
