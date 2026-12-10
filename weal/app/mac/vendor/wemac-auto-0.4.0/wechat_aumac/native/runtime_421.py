"""Runtime gate for build 270601, checked before process discovery or attach.

Frida 17.27.6 fixed macOS code-page permission races during attach/detach.
The staged 17.28.1 also includes the subsequent agent-container cleanup fix.
This version check is not a guarantee of target or hook lifecycle stability.
"""
from __future__ import annotations

FRIDA_VERSION = '17.28.1'


def validate_runtime(version):
    """Fail before attaching; untested runtime versions are not silently allowed."""
    if version != FRIDA_VERSION:
        raise ValueError(f'4.2.1 requires validated Frida {FRIDA_VERSION}; found {version!r}. '
                         'The older runtime can crash busy macOS clients during detach. '
                         'Use the staged runtime; do not retry with the old version.')
