"""Exercise Wendi's real Mac video helper through the same JS interface used for incoming MP4s."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest


TOOLS = Path(__file__).resolve().parent
ROOT = TOOLS.parent
VIDEO = ROOT / 'weal-core/tests/fixtures/owned-video.mp4'


class MacVideoFrames(unittest.TestCase):
    def test_owned_mp4_reaches_wendi_with_typed_audio_metadata(self):
        with tempfile.TemporaryDirectory(prefix='wendi-video-') as folder:
            stage = Path(folder).resolve()
            (stage / 'app').symlink_to(ROOT / 'dashboard/app', target_is_directory=True)
            (stage / 'bin').mkdir()
            helper = stage / 'bin/wendi-video-frames'
            subprocess.run(['xcrun', 'clang', '-fobjc-arc', '-mmacosx-version-min=13.0',
                            TOOLS / 'mac-package/video-frames.m', '-framework', 'AppKit',
                            '-framework', 'AVFoundation', '-framework', 'CoreMedia',
                            '-framework', 'CoreGraphics', '-o', helper], check=True)
            video = stage / 'fixture.mp4'
            video.write_bytes(VIDEO.read_bytes())
            script = """
                const {videoFrames} = require(process.argv[1]);
                videoFrames(process.argv[2], process.argv[3]).then(({bytes, ...result}) => {
                    if (bytes) result.png = bytes.subarray(0, 8).toString('hex');
                    console.log(JSON.stringify(result));
                });
            """
            run = subprocess.run(['node', '--preserve-symlinks', '-e', script,
                                  stage / 'app/video/frames.cjs', stage, video],
                                 text=True, capture_output=True, check=True, timeout=60)
            result = json.loads(run.stdout)
            self.assertTrue(result['ok'], result)
            self.assertIs(result['audioPresent'], True)
            self.assertIs(result['audioRead'], False)
            self.assertGreater(result['frames'], 0)
            self.assertEqual(result['png'], '89504e470d0a1a0a')
            self.assertEqual(list(stage.glob('video-frames-*.png')), [])


if __name__ == '__main__':
    unittest.main()
