# ONNX Runtime Swift package

The iOS target resolves [IMGLYONNXRuntime-swift](https://github.com/imgly/IMGLYONNXRuntime-swift)
through the normal versioned Swift Package Manager dependency. The package exports
Microsoft's existing `OnnxRuntimeBindings` module. It does not depend on IMG.LY's
background removal or editor products.

The initial migration uses package `1.0.0`, ONNX Runtime `1.24.2`, tag commit
`94f5d0dc0ded55400f604cfab616493cd89a6e9f` (unsigned), and the package-declared
binary archive checksum
`03f4cb6719fa308b4e521cbcf6ba4ae1bc7d52bda4f46d1cf707b0ef2a0aac9e`.
The [tagged license](https://github.com/imgly/IMGLYONNXRuntime-swift/blob/1.0.0/LICENSE.md)
is MIT, with Microsoft's original copyright and identical license text from
the original runtime archive.

The package republishes the original runtime as a dynamic XCFramework. The
publisher's relinking description is not an independently reproduced build
attestation. Its 24 included Objective-C binding files and 12 C headers in
each of the device, simulator, and macOS slices match the previous Microsoft
source and archive. The original model and tokenizer asset revisions and
checksums are unchanged. In a synthetic macOS CPU comparison of the same
pinned E5 model, all 20 vectors and six raw batch outputs matched bit-for-bit,
all six Korean/English queries had identical rankings against the original
document vectors, and invalid-path and missing-input errors remained failures.
These measurements are not evidence of an iOS device or Simulator run.

SwiftPM verifies the declared archive checksum when resolving the package.
Use the normal Xcode workspace resolution and its generated lockfile; do not
seed another archive, alter TLS, copy a package into the repository, or add a
custom update mechanism. Review the package revision, its source and binary
provenance, applicable licenses, and device and Simulator build and retrieval
behavior before accepting a Dependabot upgrade. The previous Microsoft package
commit `b7fb7f7dea8a2469e6335d95a61b8f36d0dc83b2` and archive checksum
`f7100a992d2a8135168c8afd831e6a58b465349101982aa58b3e11d36e600b54` identify
the reference used in the comparison, not an active dependency.
