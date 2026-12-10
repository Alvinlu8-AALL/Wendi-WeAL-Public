"""Reviewed ARM64 cached-artwork and HTTPS ABI for 270601.

The cache getter retains the account/device-derived EMOTICON contract; 4.2.1
inlines its string operations. The image reader accepts two libc++ strings;
HTTPS takes the same CDN job ABI as the checked file downloader. Native calls
keep account material inside WeChat. No credential extraction API is exposed.
"""
from pathlib import Path
FUNCTIONS = {'resourceKeyGetter': (63905248, 'ff8302d1fc6f04a9fa6705a9f85f06a9'), 'decodeImageFile': (66739200, 'fa67bba9f85f01a9f65702a9f44f03a9'), 'cdnHttpsDownload': (82487092, 'ff4305d1fc6f12a9f44f13a9fd7b14a9')}
CODEC_SHA256 = '8e5ac644104ec0e517d4dbd4586d01eecd3341ca0304a5ee00fac7d37692da1b'
def catalog(app):
    return {'keyGetter':'resourceKeyGetter','cipher':'AES-128-CBC','key_exported':False,
            'imageDecoder':'decodeImageFile', 'wxgfCodec': {
                'path':str(Path(app)/'Contents/Resources/MultiMediaDyn.framework/Versions/A/MultiMediaDyn'),
                'sha256':CODEC_SHA256,'abi':'wxam-5-bgra'}}
