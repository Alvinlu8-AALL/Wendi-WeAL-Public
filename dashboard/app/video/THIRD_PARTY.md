PUBLIC PACKAGE NOTE (2026-12-02): PyAV and its av.libs binaries are NOT bundled. The following is provenance of the optional baseline, not a list of shipped video libraries. See docs/VIDEO-SETUP.md. Pillow remains installed for image/GIF operations.

# Video decoder dependencies

PyAV 19.0.2 (its own code: BSD-3-Clause) and Pillow 13.0.0 (MIT-CMU) originate from the official PyPI wheels pinned by dependencies.json. Their own license files are retained under runtime-libs. These licenses do not automatically cover all libraries bundled inside the wheels.

ffmpeg-build.json records what the binary reports, not an independent licensing conclusion. The matching PyAV release points to pyav-ffmpeg 9.0.2-1. Its FFmpeg configuration patch changes the classification of libx264 and libx265. The runtime also contains those encoder DLLs. A reported LGPL string or absence of --enable-gpl alone is therefore not sufficient to clear the complete binary package for redistribution.

The complete corresponding source set and applicable terms of the FFmpeg build and its bundled libraries remain under review. PyAV source alone is not that complete set. See docs/DISTRIBUTION-AUDIT.md in the source repository or portable bundle. No application license overrides upstream terms.

Sources:
- https://pypi.org/project/av/19.0.2/
- https://github.com/PyAV-Org/pyav-ffmpeg/tree/9.0.2-1
- https://github.com/PyAV-Org/pyav-ffmpeg/blob/9.0.2-1/patches/ffmpeg.patch
- https://ffmpeg.org/legal.html
- https://pypi.org/project/Pillow/13.0.0/

Only local in-memory MP4 input is opened by the worker; external data references and external IO are disabled. No audio decode or voice service is started by this sampler.
