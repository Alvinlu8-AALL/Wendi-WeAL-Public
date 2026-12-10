"""Use owned, compiled fixture libraries. No WeChat account or program is modified."""
import importlib.util
import json
from pathlib import Path
import plistlib
import re
import struct
import subprocess
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('mac_native_port', Path(__file__).with_name('mac-native-port.py'))
port = importlib.util.module_from_spec(spec)
spec.loader.exec_module(port)
Image = port.native.Image


class NativePort(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix='weal-native-fixture-')
        cls.root = Path(cls.temp.name)
        cls.images = {}
        for arch, target in (('arm64','arm64'), ('x64','x86_64')):
            for variant in ('before','after','ambiguous'):
                extra = '' if variant == 'before' else '__attribute__((noinline)) int added(int x){return x*19+11;}\n'
                text = extra + '__attribute__((noinline)) int alpha(int x){return x*13+31;}\n'
                if variant == 'ambiguous':
                    text += '__attribute__((noinline)) int duplicate(int x){return x*13+31;}\n'
                text += '__attribute__((noinline)) int tail(int x){return x*71+59;}\n'
                source = cls.root/f'{arch}-{variant}.c'
                source.write_text(text)
                image = source.with_suffix('.dylib')
                subprocess.run(['xcrun','clang','-dynamiclib','-arch',target,'-mmacosx-version-min=13.0',
                                '-O1',str(source),'-o',str(image)],check=True,capture_output=True)
                symbols = subprocess.check_output(['nm','-arch',target,'-gU',image],text=True)
                address = int(re.search(r'^([0-9a-f]+) T _alpha$',symbols,re.M)[1],16)
                cls.images[arch,variant] = image,address

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def test_real_arm_and_intel_libraries_and_unique_migration_candidates(self):
        for arch in port.native.CPUS:
            with self.subTest(arch=arch):
                before,address = self.images[arch,'before']
                after,_ = self.images[arch,'after']
                with Image(before,arch) as image:
                    baseline = port.capture(image,[('text_entry_fixture',address-image.base)])
                    self.assertEqual(image.minimum,'13.0.0')
                    self.assertGreater(len(image.functions),1)
                with Image(after,arch) as image:
                    report = port.compare(image,baseline)
                self.assertEqual(report['anchors'][0]['status'],'exact_candidate')
                self.assertFalse(report['verified_for_messaging'])
                self.assertFalse(report['executable_profile'])
                self.assertNotIn(str(self.root),json.dumps(report))

    def test_ambiguous_code_is_not_turned_into_an_address_choice(self):
        for arch in port.native.CPUS:
            before,address = self.images[arch,'before']
            with Image(before,arch) as image:
                baseline = port.capture(image,[('entry',address-image.base)])
            with Image(self.images[arch,'ambiguous'][0],arch) as image:
                report = port.compare(image,baseline)
            self.assertEqual(report['anchors'][0]['status'],'ambiguous')
            self.assertEqual(len(report['anchors'][0]['candidate_rvas']),2)

    def test_invalid_offsets_cross_architecture_and_bad_manifest_are_rejected(self):
        before,address = self.images['arm64','before']
        with Image(before,'arm64') as image:
            with self.assertRaisesRegex(ValueError,'not_function_start'):
                image.function(address-image.base+4)
            with self.assertRaises(ValueError):
                image.read(image.size,1)
            baseline = port.capture(image,[('entry',address-image.base)])
        with Image(self.images['x64','after'][0],'x64') as image:
            with self.assertRaisesRegex(ValueError,'architecture_mismatch'):
                port.compare(image,baseline)
        baseline['anchors'][0]['bytes'] = True
        with self.assertRaises(ValueError):
            port.validate_baseline(baseline)

    def test_arm64e_inventory_does_not_authorize_an_arm64_profile(self):
        before,address = self.images['arm64','before']
        with Image(before,'arm64') as image:
            baseline = port.capture(image,[('entry',address-image.base)])
        data=bytearray(before.read_bytes());struct.pack_into('<I',data,8,0x80000002)
        variant=self.root/'arm64e-fixture.dylib';variant.write_bytes(data)
        with Image(variant,'arm64') as image:
            self.assertEqual(image.summary()['cpu_subtype'],0x80000002)
            with self.assertRaisesRegex(ValueError,'architecture_mismatch'):
                port.compare(image,baseline)

    def test_universal_file_slice_hashes_and_overlap_rejection(self):
        arm=self.images['arm64','before'][0].read_bytes()
        intel=self.images['x64','before'][0].read_bytes()
        first=4096;second=(first+len(arm)+4095)//4096*4096
        head=struct.pack('>II',0xCAFEBABF,2)+struct.pack('>IIQQII',0x0100000C,0,first,len(arm),12,0)+struct.pack('>IIQQII',0x01000007,3,second,len(intel),12,0)
        file=self.root/'universal.dylib'
        file.write_bytes(head+bytes(first-len(head))+arm+bytes(second-first-len(arm))+intel)
        for arch in port.native.CPUS:
            with Image(file,arch) as combined, Image(self.images[arch,'before'][0],arch) as thin:
                self.assertEqual(combined.sha256(),thin.sha256())
        bad=bytearray(file.read_bytes());struct.pack_into('>Q',bad,48,first)
        broken=self.root/'overlapping.dylib';broken.write_bytes(bad)
        with self.assertRaisesRegex(ValueError,'image_overlap'):
            Image(broken,'arm64')
        bad=bytearray(file.read_bytes());struct.pack_into('>I',bad,12,2)
        broken.write_bytes(bad)
        with self.assertRaisesRegex(ValueError,'image_architecture'):
            Image(broken,'arm64')

    def test_application_layout_discovery_and_path_boundary(self):
        app=self.root/'Fixture.app';(app/'Contents/Resources').mkdir(parents=True)
        (app/'Contents/MacOS').mkdir()
        (app/'Contents/Info.plist').write_bytes(plistlib.dumps({'CFBundleIdentifier':'com.tencent.xinWeChat',
            'CFBundleVersion':'fixture-build','CFBundleShortVersionString':'fixture-version','CFBundleExecutable':'WeChat'}))
        source=self.images['arm64','before'][0]
        (app/'Contents/MacOS/WeChat').write_bytes(source.read_bytes())
        report=port.native.inspect_app(app,'arm64')
        self.assertEqual(report['image']['relative_path'],'Contents/MacOS/WeChat')
        self.assertFalse(report['messaging_verified'])
        (app/'Contents/Resources/wechat.dylib').symlink_to(source)
        report=port.native.inspect_app(app,'arm64')
        self.assertEqual(report['image']['relative_path'],'Contents/MacOS/WeChat')

    def test_file_change_during_analysis_is_detected(self):
        file=self.root/'changing.dylib';file.write_bytes(self.images['arm64','before'][0].read_bytes())
        with Image(file,'arm64') as image:
            with file.open('ab') as stream:stream.write(b'change')
            with self.assertRaisesRegex(ValueError,'image_changed'):
                image.sha256()

    def test_replacing_a_file_during_analysis_is_detected(self):
        file=self.root/'replaced.dylib';file.write_bytes(self.images['arm64','before'][0].read_bytes())
        replacement=self.root/'replacement.dylib';replacement.write_bytes(file.read_bytes())
        with Image(file,'arm64') as image:
            replacement.replace(file)
            with self.assertRaisesRegex(ValueError,'image_changed'):
                image.sha256()


if __name__ == '__main__':
    unittest.main()
