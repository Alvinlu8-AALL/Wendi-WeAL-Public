# WeChat auMac 0.4.0

This directory contains the upstream runtime source from the pinned Wemac-auto
commit. The import preserves the upstream source bytes and validation logic.
The MIT license and copyright notice are in LICENSE. PROVENANCE.json lists
each source file and its SHA-256 digest.

Source and dependency declarations are included. App copies, profiles, compiled
helpers, personal data, tests and research scripts are outside this import.
The upstream 270601 backend targets its pinned arm64 isolated client. It does
not establish support for build 270604 or for a running official WeChat login.

Upstream [Wemac-auto, commit 2154537](https://github.com/HaoyeShen/Wemac-auto/tree/2154537556ba1f5fb85bbe3d8c77a18217eec4e8)
