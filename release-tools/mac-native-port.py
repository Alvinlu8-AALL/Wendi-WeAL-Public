"""Capture and compare exact native function fingerprints without executing WeChat.

Matching code is a review candidate, never proof of ABI/layout compatibility or a
ready-to-run hook. This developer tool writes no executable address table.
"""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('weal_native_image', ROOT/'weal/app/mac/native_image.py')
native = importlib.util.module_from_spec(spec)
spec.loader.exec_module(native)


def capture(image, anchors):
    if image.encrypted:
        raise ValueError('encrypted_image')
    if not 1 <= len(anchors) <= 64 or len({name for name, _ in anchors}) != len(anchors):
        raise ValueError('invalid_anchors')
    records = []
    for name, rva in anchors:
        if not re.fullmatch(r'[a-z][a-z0-9_]{0,63}', name):
            raise ValueError('invalid_anchor_name')
        data = image.function(rva)
        if len(data) < 16:
            raise ValueError('anchor_too_short')
        records.append({'name': name, 'rva': hex(rva), 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()})
    return {'format': 'weal-native-anchors-v1', 'image': image.summary(), 'anchors': records,
            'verified_for_messaging': False, 'executable_profile': False}


def validate_baseline(value):
    if not isinstance(value, dict) or value.get('format') != 'weal-native-anchors-v1':
        raise ValueError('invalid_baseline')
    image, anchors = value.get('image'), value.get('anchors')
    if not isinstance(image, dict) or image.get('architecture') not in native.CPUS or not isinstance(anchors, list) or not 1 <= len(anchors) <= 64:
        raise ValueError('invalid_baseline')
    if not re.fullmatch(r'[a-f0-9]{64}', str(image.get('sha256', ''))):
        raise ValueError('invalid_baseline_hash')
    if type(image.get('cpu_subtype')) is not int or not 0 <= image['cpu_subtype'] <= 0xFFFFFFFF:
        raise ValueError('invalid_baseline_architecture')
    names = set()
    for anchor in anchors:
        if not isinstance(anchor, dict):
            raise ValueError('invalid_anchor')
        name, size, sha, rva = (anchor.get(k) for k in ('name','bytes','sha256','rva'))
        if not isinstance(name, str) or not re.fullmatch(r'[a-z][a-z0-9_]{0,63}', name) or name in names:
            raise ValueError('invalid_anchor_name')
        if type(size) is not int or not 16 <= size <= 1024*1024 or not re.fullmatch(r'[a-f0-9]{64}', str(sha)):
            raise ValueError('invalid_anchor_hash')
        if not isinstance(rva, str) or not re.fullmatch(r'0x[0-9a-f]{1,16}', rva):
            raise ValueError('invalid_anchor_address')
        names.add(name)
    return value


def compare(image, baseline):
    baseline = validate_baseline(baseline)
    if image.arch != baseline['image']['architecture'] or image.subtype != baseline['image']['cpu_subtype']:
        raise ValueError('architecture_mismatch')
    if image.encrypted:
        raise ValueError('encrypted_image')
    wanted = {(a['bytes'], a['sha256']) for a in baseline['anchors']}
    sizes = {length for length, _ in wanted}
    hits = {key: [] for key in wanted}
    # Length filtering keeps this bounded even for large main images. Function
    # boundaries come from LC_FUNCTION_STARTS; arbitrary byte matches are ignored.
    for index, address in enumerate(image.functions):
        end = image.functions[index+1] if index+1 < len(image.functions) else image.code['address']+image.code['size']
        length = end-address
        if length not in sizes:
            continue
        key = (length, hashlib.sha256(image.function(address-image.base)).hexdigest())
        if key in hits and len(hits[key]) < 65:
            hits[key].append(address-image.base)
    target = image.summary()
    records = []
    for anchor in baseline['anchors']:
        matches = hits[anchor['bytes'], anchor['sha256']]
        same = baseline['image']['sha256'] == target['sha256']
        status = 'not_found' if not matches else 'ambiguous' if len(matches) != 1 else 'same_image' if same else 'exact_candidate'
        records.append({'name': anchor['name'], 'status': status, 'source_rva': anchor['rva'],
                        'candidate_rvas': [hex(x) for x in matches[:64]], 'more_candidates': len(matches) > 64})
    return {'format': 'weal-native-comparison-v1', 'source_sha256': baseline['image']['sha256'],
            'target': target, 'anchors': records, 'verified_for_messaging': False, 'executable_profile': False,
            'next_step': 'Review function purpose, calling convention, referenced data and object layouts; then validate the native driver separately.'}


def argument(value):
    try:
        name, address = value.split('=', 1)
        return name, int(address, 0)
    except ValueError:
        raise argparse.ArgumentTypeError('Use name=0xRVA')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('operation', choices=('capture','compare'))
    parser.add_argument('--image', type=Path, required=True)
    parser.add_argument('--arch', choices=native.CPUS, required=True)
    parser.add_argument('--anchor', action='append', type=argument, default=[])
    parser.add_argument('--baseline', type=Path)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    try:
        with native.Image(args.image, args.arch) as image:
            if args.operation == 'capture':
                result = capture(image, args.anchor)
            else:
                if not args.baseline or args.baseline.stat().st_size > 65536:
                    raise ValueError('invalid_baseline')
                result = compare(image, json.loads(args.baseline.read_text(encoding='utf8')))
        with args.out.open('x', encoding='utf8') as output:
            output.write(json.dumps(result, ensure_ascii=False, indent=2)+'\n')
        print('Report saved. No program was modified or executed. Messaging compatibility is unverified.')
    except (OSError, ValueError, TypeError) as error:
        # Do not include absolute paths or arbitrary exception text in reports.
        code = str(error) if isinstance(error, ValueError) and re.fullmatch(r'[a-z_]+', str(error)) else 'porting_failed'
        parser.exit(1, code+'\n')
