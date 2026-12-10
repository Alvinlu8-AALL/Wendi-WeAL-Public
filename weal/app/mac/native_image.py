"""Read-only Mach-O inventory. No process attachment, library loading or chat access.

The file layout is defined by Apple's mach-o/loader.h and mach-o/fat.h.
All file offsets are checked against the selected slice, not the containing fat file.
"""
import argparse
import bisect
import hashlib
import json
import os
from pathlib import Path
import plistlib
import struct
import uuid

CPUS = {'arm64': 0x0100000C, 'x64': 0x01000007}
SUBTYPES = {'arm64': (0, 2), 'x64': (3, 8)}


class ImageError(ValueError):
    pass


def require(value, code='image_format'):
    if not value:
        raise ImageError(code)


class Image:
    def __init__(self, file, arch, *, functions=True):
        require(arch in CPUS, 'image_architecture')
        self.file = Path(file)
        self.stream = self.file.open('rb')
        self.before = os.fstat(self.stream.fileno())
        self.offset, self.size = 0, self.before.st_size
        self.arch = arch
        self.sections, self.segments, self.functions = [], [], []
        self.uuid, self.encrypted, self.chained = None, False, False
        self.minimum = None
        self.read_functions = functions
        try:
            self._parse()
        except BaseException:
            self.close()
            raise

    def close(self):
        self.stream.close()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def unchanged(self):
        current = os.fstat(self.stream.fileno())
        fields = ('st_ino', 'st_dev', 'st_size', 'st_mtime_ns', 'st_ctime_ns')
        require(all(getattr(current, key) == getattr(self.before, key) for key in fields), 'image_changed')
        require(os.path.samestat(current, self.file.stat()), 'image_changed')

    def read(self, offset, length):
        require(0 <= offset <= self.size and 0 <= length <= self.size - offset, 'image_bounds')
        self.stream.seek(self.offset + offset)
        value = self.stream.read(length)
        require(len(value) == length, 'image_truncated')
        return value

    def _parse(self):
        head = self.read(0, 8)
        magic = head[:4]
        formats = {b'\xca\xfe\xba\xbe': ('>', False), b'\xca\xfe\xba\xbf': ('>', True),
                   b'\xbe\xba\xfe\xca': ('<', False), b'\xbf\xba\xfe\xca': ('<', True)}
        selected_cpu = None
        if magic in formats:
            endian, wide = formats[magic]
            count = struct.unpack(endian+'I', head[4:])[0]
            require(1 <= count <= 64)
            record = struct.Struct(endian + ('IIQQII' if wide else 'IIIII'))
            table_end = 8 + count * record.size
            table = self.read(8, count * record.size)
            ranges, chosen = [], []
            for n in range(count):
                cpu, subtype, start, size, align, *rest = record.unpack_from(table, n * record.size)
                require(align <= 31 and size >= 32 and start >= table_end and start % (1 << align) == 0)
                require(start <= self.size and size <= self.size-start, 'image_bounds')
                require(not rest or rest[0] == 0)
                ranges.append((start, start+size))
                if cpu == CPUS[self.arch]:
                    variant = subtype & 0x00FFFFFF
                    if variant in SUBTYPES[self.arch]:
                        chosen.append((SUBTYPES[self.arch].index(variant), start, size, cpu, subtype))
            ranges.sort()
            require(all(a[1] <= b[0] for a, b in zip(ranges, ranges[1:])), 'image_overlap')
            require(chosen, 'image_architecture')
            chosen.sort()
            require(len(chosen) == 1 or chosen[0][0] != chosen[1][0], 'image_architecture')
            _, self.offset, self.size, *selected_cpu = chosen[0]
        require(self.read(0, 4) == b'\xcf\xfa\xed\xfe', 'image_format')
        _, cpu, subtype, filetype, count, length, _, _ = struct.unpack('<8I', self.read(0, 32))
        require(cpu == CPUS[self.arch] and (subtype & 0x00FFFFFF) in SUBTYPES[self.arch], 'image_architecture')
        require(selected_cpu is None or selected_cpu == [cpu, subtype], 'image_architecture')
        self.subtype = subtype
        require(filetype in (2, 6, 8) and 0 < count <= 8192 and 8*count <= length <= 16*1024*1024)
        data = self.read(32, length)
        cursor, starts = 0, None
        for _ in range(count):
            require(cursor+8 <= len(data))
            command, size = struct.unpack_from('<II', data, cursor)
            require(size >= 8 and size % 8 == 0 and size <= len(data)-cursor)
            part = data[cursor:cursor+size]
            if command == 0x19:  # LC_SEGMENT_64
                self._segment(part)
            elif command == 0x1B:  # LC_UUID
                require(size == 24 and self.uuid is None)
                self.uuid = str(uuid.UUID(bytes=part[8:24])).upper()
            elif command == 0x26:  # LC_FUNCTION_STARTS
                require(size == 16 and starts is None)
                starts = struct.unpack_from('<II', part, 8)
            elif command == 0x2C:  # LC_ENCRYPTION_INFO_64
                require(size >= 24)
                cryptoff, cryptsize, cryptid = struct.unpack_from('<III', part, 8)
                require(cryptoff <= self.size and cryptsize <= self.size-cryptoff)
                self.encrypted |= cryptid != 0
            elif command == 0x80000034:
                self.chained = True
            elif command in (0x24, 0x32):
                require(size >= (16 if command == 0x24 else 24))
                if command == 0x32:
                    require(struct.unpack_from('<I', part, 8)[0] == 1, 'image_platform')
                value = struct.unpack_from('<I', part, 8 if command == 0x24 else 12)[0]
                self.minimum = f'{value >> 16}.{(value >> 8) & 255}.{value & 255}'
            cursor += size
        require(cursor == len(data) and self.segments and self.uuid is not None)
        bases = [s['address'] for s in self.segments if s['file_size'] and s['file_offset'] == 0]
        require(len(bases) == 1, 'image_base')
        self.base = bases[0]
        code = [s for s in self.sections if s['name'] == '__text' and s['executable'] and s['size']]
        require(len(code) == 1, 'image_code_section')
        self.code = code[0]
        if starts and not self.encrypted and self.read_functions:
            require(starts[1] <= 16*1024*1024)
            self._functions(self.read(*starts))
        self.unchanged()

    @staticmethod
    def name(value):
        raw = value.split(b'\0', 1)[0]
        require(all(32 <= x <= 126 for x in raw))
        return raw.decode('ascii')

    def _segment(self, data):
        require(len(data) >= 72)
        name, address, span, offset, length, maxprot, prot, count, _ = struct.unpack_from('<16sQQQQiiII', data, 8)
        require(count <= 2048 and len(data) == 72+80*count)
        require(offset <= self.size and length <= self.size-offset and span >= length)
        require(address+span <= 0xFFFFFFFFFFFFFFFF and not (prot & ~7))
        segment = {'name': self.name(name), 'address': address, 'size': span, 'file_offset': offset, 'file_size': length}
        self.segments.append(segment)
        for n in range(count):
            name, parent, start, size, fileoff, align, _, _, flags, _, _, _ = struct.unpack_from('<16s16sQQ8I', data, 72+n*80)
            require(self.name(parent) == segment['name'] and address <= start <= address+span and size <= address+span-start)
            require(align <= 31)
            zerofill = (flags & 255) in (1, 12, 18)
            if not zerofill:
                require(offset <= fileoff <= offset+length and size <= offset+length-fileoff, 'image_bounds')
                require(start-address == fileoff-offset, 'image_section_mapping')
            self.sections.append({'name': self.name(name), 'segment': segment['name'], 'address': start,
                                  'size': size, 'offset': fileoff, 'executable': bool(prot & 4), 'zerofill': zerofill})

    def _functions(self, data):
        position, address, ended = 0, self.base, False
        while position < len(data):
            value, shift = 0, 0
            while True:
                require(position < len(data) and shift < 64, 'image_function_table')
                byte = data[position]; position += 1
                value |= (byte & 127) << shift
                if not byte & 128:
                    break
                shift += 7
            require(value <= 0xFFFFFFFFFFFFFFFF, 'image_function_table')
            if value == 0:
                ended = True
                require(not any(data[position:]), 'image_function_table')
                break
            address += value
            require(self.code['address'] <= address < self.code['address']+self.code['size'], 'image_function_table')
            require(self.arch != 'arm64' or address % 4 == 0, 'image_function_table')
            self.functions.append(address)
            require(len(self.functions) <= 2_000_000, 'image_function_table')
        require(ended or not data, 'image_function_table')

    def sha256(self):
        digest = hashlib.sha256()
        for offset in range(0, self.size, 1024*1024):
            digest.update(self.read(offset, min(1024*1024, self.size-offset)))
        self.unchanged()
        return digest.hexdigest()

    def function(self, rva):
        address = self.base+rva
        index = bisect.bisect_left(self.functions, address)
        require(index < len(self.functions) and self.functions[index] == address, 'not_function_start')
        end = self.functions[index+1] if index+1 < len(self.functions) else self.code['address']+self.code['size']
        require(0 < end-address <= 1024*1024, 'function_size')
        return self.read(self.code['offset']+address-self.code['address'], end-address)

    def summary(self):
        return {'architecture': self.arch, 'cpu_subtype': self.subtype, 'uuid': self.uuid, 'sha256': self.sha256(), 'bytes': self.size,
                'code_bytes': self.code['size'], 'function_count': len(self.functions), 'minimum_macos': self.minimum,
                'encrypted': self.encrypted, 'chained_fixups': self.chained}


def inspect_app(app, arch):
    app = Path(app).resolve(strict=True)
    plist = (app/'Contents/Info.plist').resolve(strict=True)
    require(plist.is_relative_to(app), 'application_metadata')
    with plist.open('rb') as source:
        metadata_bytes = source.read(1024*1024+1)
    require(len(metadata_bytes) <= 1024*1024, 'application_metadata')
    metadata = plistlib.loads(metadata_bytes)
    require(isinstance(metadata, dict), 'application_metadata')
    require(metadata.get('CFBundleIdentifier') == 'com.tencent.xinWeChat', 'application_identity')
    executable = metadata.get('CFBundleExecutable', '')
    require(isinstance(executable, str) and executable and Path(executable).name == executable and executable not in ('.','..'), 'application_metadata')
    candidates = ['Contents/Resources/wechat.dylib', 'Contents/Frameworks/wechat.dylib', 'Contents/MacOS/'+executable]
    available, best = [], None
    # Only known main-image locations; never scan account containers or arbitrary libraries.
    for relative in candidates:
        try:
            file = (app/relative).resolve(strict=True)
            require(file.is_relative_to(app), 'application_image_path')
            architectures = []
            for cpu in CPUS:
                try:
                    with Image(file, cpu, functions=False):
                        architectures.append(cpu)
                        if cpu not in available:
                            available.append(cpu)
                except ImageError:
                    continue
            with Image(file, arch, functions=False) as image:
                if best is None or image.code['size'] > best[0]:
                    best = (image.code['size'], file, relative, architectures)
        except FileNotFoundError:
            continue
        except ImageError:
            continue
    require(best, 'image_architecture' if available else 'image_not_found')
    with Image(best[1], arch) as image:
        result = image.summary()
    require(plist.read_bytes() == metadata_bytes, 'image_changed')
    version = str(metadata.get('CFBundleShortVersionString', ''))[:80]
    release = metadata.get('WeChatBundleVersion')
    return {'schema_version': 1, 'ok': True, 'version': version,
            'release': release if isinstance(release, str) and 0 < len(release) <= 80 else version,
            'build': str(metadata.get('CFBundleVersion', ''))[:80], 'architectures': best[3],
            'image': {'relative_path': best[2], **result}, 'messaging_verified': False}


def bundled_receive_decoder(report):
    # The decoder belongs to WeAL. The inspected application's path and its
    # metadata never participate in selecting a library to load.
    import ctypes
    contents = Path(__file__).resolve().parents[3]
    path = contents / 'Frameworks' / 'libWeALReceive.dylib'
    try:
        if (Path(__file__).resolve().parent != contents / 'Resources/app/mac' or
                contents.name != 'Contents' or path.resolve(strict=True) != path):
            raise ValueError('unexpected decoder location')
        with (contents / 'Info.plist').open('rb') as stream:
            if plistlib.load(stream).get('CFBundleIdentifier') != 'org.wendi.public.weal':
                raise ValueError('unexpected decoder host')
        decoder = ctypes.CDLL(str(path))
        # Check that the selected-chat ABI is exported in this packaged library.
        getattr(decoder, 'weal_mac_receive_decode_chat')
        image = report['image']
        lookup = getattr(decoder, 'weal_mac_receive_profile_for_image', None)
        if lookup is not None:
            lookup.argtypes = [ctypes.c_char_p, ctypes.c_uint32, ctypes.c_char_p, ctypes.c_char_p]
            lookup.restype = ctypes.c_char_p
            raw_profile = lookup(image['architecture'].encode('ascii'), image['cpu_subtype'],
                                 report['build'].encode('ascii'), image['sha256'].encode('ascii'))
            if raw_profile is None:
                return {'loaded': True, 'layout_matches': False}
        else:
            # Older packaged libraries expose only the original layout. Exact
            # comparison below still rejects a newer image; never relabel it.
            decoder.weal_mac_receive_profile.restype = ctypes.c_char_p
            raw_profile = decoder.weal_mac_receive_profile()
        profile = json.loads(raw_profile)
        matches = (profile['abi_version'] == 1 and profile['build'] == report['build']
                   and profile['architecture'] == image['architecture']
                   and profile['cpu_subtype'] == image['cpu_subtype']
                   and profile['slice_sha256'] == image['sha256'])
        return {'loaded': True, 'layout_matches': matches}
    except (AttributeError, KeyError, OSError, TypeError, ValueError):
        return {'loaded': False, 'layout_matches': False}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--app', type=Path, required=True)
    parser.add_argument('--arch', choices=CPUS, required=True)
    parser.add_argument('--with-bundled-decoder', action='store_true')
    args = parser.parse_args()
    try:
        report = inspect_app(args.app, args.arch)
        if args.with_bundled_decoder:
            report['receive_decoder'] = bundled_receive_decoder(report)
        print(json.dumps(report, ensure_ascii=False))
    except (OSError, ValueError, struct.error, KeyError, TypeError) as error:
        code = str(error) if isinstance(error, ImageError) else 'image_access' if isinstance(error, PermissionError) else 'image_unavailable'
        print(json.dumps({'ok': False, 'error': code, 'messaging_verified': False}))
        raise SystemExit(1)
