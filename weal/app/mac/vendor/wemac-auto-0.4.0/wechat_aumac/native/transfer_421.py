"""Independently reviewed 270601 CDN layouts and immutable helper fingerprints.

No account secrets are part of this catalog. Helpers live outside the app bundle
so installing them does not change the running client's code signature.
"""
from pathlib import Path

UPLOAD_SHA256 = 'f8b23e32dbe8e09e8aae90b66c97b66ebc9941f909f2bc04223ada27fb844bd5'
DOWNLOAD_SHA256 = 'e24aab6727daafb47dd57efe8df113fd2a3a0e957e6f1bdabdce89e6aa1777ad'
CALLBACK_VTABLE = 0x85ff150
FUNCTIONS = {
    'snsContextGetter': (0x3c329b4, '686f02f0009141f9c0035fd6ffc300d1'),
    'snsCallbackFactory': (0x3be84cc, 'f85fbca9f65701a9f44f02a9fd7b03a9'),
    'snsCdnSend': (0x4eaa000, 'ff4305d1fc6f12a9f44f13a9fd7b14a9'),
    'snsRequestCopy': (0x2c32114, 'f44fbea9fd7b01a9fd430091f40301aa'),
    'cdnDownload': (0x4eaa110, 'ff4305d1fc6f12a9f44f13a9fd7b14a9'),
}

def catalog(bundle_id):
    root=Path.home()/'Library/Containers'/bundle_id/'Data/Library/Caches/Wemac-auto'
    upload={'path':str(root/'Native'/('cdn-upload-421-'+UPLOAD_SHA256[:12]+'.dylib')),'sha256':UPLOAD_SHA256}
    download={'path':str(root/'Native'/('cdn-download-421-'+DOWNLOAD_SHA256[:12]+'.dylib')),'sha256':DOWNLOAD_SHA256}
    common={'callbackVtableOffset':CALLBACK_VTABLE}
    return {
        'nativeSnsUpload':{**common,'bridge':dict(upload),'cacheRoot':str(root/'SNS')},
        'nativeFileUpload':{**common,'bridge':dict(upload),'cacheRoot':str(root/'Uploads'),'fileUploads':True},
        'nativeCdnDownload':{**common,'bridge':download,'cacheRoot':str(root/'Downloads')},
    }
