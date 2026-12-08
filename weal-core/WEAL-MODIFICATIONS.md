# WeAL independent service, based on WeRC 1.2.16

Pinned upstream commit: 1987cf8060a902e2d3778f803ea3490e61ebd96f.

The application, local-host, infrastructure, HTTP/MCP, native receive/send and all
other service crates are unmodified upstream. The desktop host is adapted to use
WeAL's inherited stdin/stdout command bridge, hidden IPC-only WebView, own profile,
own product identity, own notifications and own update policy. The visible UI is
WeAL's existing Electron frontend. No installed or running WeRC application is
required. Original upstream and third-party licences are retained.

WeALService.exe is built from this tree. Official release helper components are
verified against the published archive hash and component manifest. Their hashes
are compiled into the service. A schema migration is tested on a backup copy
before production deployment. No private account data belongs in source/builds.

Build completion does not establish feature parity or recipient delivery. See the
separate compatibility matrix and live verification evidence.
