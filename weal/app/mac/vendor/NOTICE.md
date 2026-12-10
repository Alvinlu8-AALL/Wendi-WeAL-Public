# Mac message-interface dependencies

- `ws` 8.23.1, MIT license, https://github.com/websockets/ws
  - Unmodified npm package source. No install scripts or native optional dependencies were installed.
  - Source archive: https://registry.npmjs.org/ws/-/ws-8.23.1.tgz
  - SHA-512 (base64): `1rzWDSN0NOi3tpwgHsQExjWRoKUGtjCkJ2gZRaaRtzhYLboMytOI9pj9PU7yCgY37auqdd4OyLofZDbkeuZmPA==`
  - License: `ws-8.23.1/LICENSE`.
- `sax` 1.6.1, Blue Oak Model License 1.0.0, https://github.com/isaacs/sax-js
  - Unmodified parser and license, identical to the copy already bundled with Wendi.
  - License: `sax-1.6.1/LICENSE.md`.

The independently written OneBot adapter uses the documented local WebSocket/HTTP protocol described at
https://github.com/Gusion1017/WeChat-ChatBot-Mac/blob/main/docs/bridge.md .
No source or binaries from that project's native hook, bridge or modified WeChat are included.
This protocol reference is not an endorsement or a claim of tested native compatibility.

All original dependency licenses remain beside their source files. The Windows implementation's separate attribution remains in the repository-level NOTICE.
