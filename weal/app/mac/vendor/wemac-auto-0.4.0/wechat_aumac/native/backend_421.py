"""Locally developed 4.2.1 / 270601 backend, with explicit validation stages.

These addresses were reviewed against the isolated ARM64 binary. They are not
relocations of the 4.2.0 send ABI: 270601 uses a different asynchronous wrapper.
The lifetime/completion contract was checked in a separate offline lab. Text,
media, quote, revoke and Moments reads subsequently received real server
acknowledgements in authorized tests. Moments writes retain explicit experimental
selection. File sends, exact attachment downloads and one-image Moments uploads
were also verified with synthetic files. The database exposes reviewed column
contracts for exact contacts, scoped history, sessions and media resources.
Resource decoding and HTTPS use their independently reviewed 270601 catalog;
per-operation live verification is recorded separately from send capabilities.
"""
from __future__ import annotations
from . import transfer_421, database_421, resources_421

BACKEND_ID = 'frida-270601-local-v1'
BUILD = '270601'
BUNDLE_ID = 'com.wemac.auto.mac421'
CORE_SHA256 = 'beb5f5d95f644e72b1414bc2d3af32d41a2030bda25406814529729b84a5294b'
HELPER_SHA256 = 'c8ad9db263f7844a18613de6bafa8a497f5017f5681c182cdfb9a54accfc55b2'
MODES = frozenset({'inventory', 'codec', 'receive', 'observe', 'full'})
VERIFIED_CAPABILITIES = (
    'send_text_server_ack', 'send_image_server_ack', 'send_sticker_server_ack',
    'send_voice_server_ack', 'send_video_server_ack', 'send_quote_server_ack',
    'revoke_message_server_ack', 'read_moments_server_ack',
    'send_file_server_ack', 'download_attachment_bytes_verified',
    'publish_image_moment_server_ack',
)

# Heads are independent of the input profile and checked again in the process.
FUNCTIONS = {
    'serializeText': (0x2887580, 'ff0301d1f44f02a9fd7b03a9fdc30091'),
    'parseTextResponse': (0x2887624, 'f657bda9f44f01a9fd7b02a9fd830091'),
    'bufferPtr': (0x3c0deec, 'f44fbea9fd7b01a9fd430091f30301aa'),
    'bufferLength': (0x3c0df2c, '080040f9000d40b9c0035fd6080040f9'),
    'requestConstructor': (0x3c0f840, '1ffc00a9884f02f008c10291080000f9'),
    'requestDestructor': (0x3c10e20, 'f44fbea9fd7b01a9fd430091f30300aa'),
    'parseProtobuf': (0x4ea64c4, 'ff0303d1f44f0aa9fd7b0ba9fdc30291'),
    'serializeProtobuf': (0x4ea6a6c, 'e10308aa1f7d00a91f0900f98bffff17'),
    'sizedDelete': (0x653c614, '10120190100640f900021fd610120190'),
    'singleton': (0x3c329b4, '686f02f0009141f9c0035fd6ffc300d1'),
    'accountGetter': (0x3c380d8, 'ff4301d1f65702a9f44f03a9fd7b04a9'),
    'parseSyncResponse': (0x3bbd024, 'f657bda9f44f01a9fd7b02a9fd830091'),
    'descriptorText421': (0x2886ac8, 'f44fbea9fd7b01a9fd430091f30308aa'),
    'factoryText421': (0x2887300, 'f657bda9f44f01a9fd7b02a9fd830091'),
    'submitGeneric421': (0x3bfccc4, 'fa67bba9f85f01a9f65702a9f44f03a9'),
    'expectedManagerSend': (0x3c2aac0, '004000d1b1fcff17ff0307d1f85f18a9'),
    'databaseVersion': (0x4c7c958, '40078652c005a072c0035fd6f657bda9'),
    'databaseExec': (0x4d1f298, 'ff0302d1fc6f02a9fa6703a9f85f04a9'),
    'databasePrepare': (0x4cd2724, 'e60304aae50303aa03108052040080d2'),
    'databaseLockPrepare': (0x4cd2174, 'fc6fbaa9fa6701a9f85f02a9f65703a9'),
    'databaseClose': (0x4c7d5dc, '800b00b4ff4301d1f65702a9f44f03a9'),
    'databaseMutexTry': (0x4cdb500, 'fd7bbfa9fd030091ab856194a8008052'),
    'databaseMutexLeave': (0x4cdb520, 'a2856114f44fbea9fd7b01a9fd430091'),
    'databaseEnter': (0x4cdb684, 'a00000b4a8de01b01f2003d501c142f9'),
    'databaseLeave': (0x4cdb69c, 'a00000b4a8de01b01f2003d501c942f9'),
}
DATABASE_HELPER_SHA256 = '766d9b86a429f1d4e59769b8d5fe35ef74333762d7cf5910841a5fcef7b93b5b'
FUNCTIONS.update(transfer_421.FUNCTIONS)
FUNCTIONS.update(resources_421.FUNCTIONS)
REQUEST_TYPES = {'text': {'constructor': 'requestConstructor',
                          'destructor': 'requestDestructor', 'size': 48}}

# Sizes come from each 270601 scene's request/response member boundaries;
# constructors/destructors come from its factory and exception cleanup paths.
CODECS = {
    'image': (392, 0x451f9a0, '080a02d008e10591080000f91f7801b9', 0x4523c90, 'f44fbea9fd7b01a9fd430091f30300aa'),
    'video': (336, 0x451fad0, '1f4001b9080a02d008410f91087c00a9', 0x452d600, 'f44fbea9fd7b01a9fd430091f30300aa'),
    'voice': (152, 0x3c0f8a0, '486f02f008210191894f02f029610891', 0x3c13568, 'f44fbea9fd7b01a9fd430091f30300aa'),
    'sticker': (56, 0x451fd64, '080a02d008e132911ffc02a9087c00a9', 0x4543718, 'f44fbea9fd7b01a9fd430091f30300aa'),
    'app_message': (104, 0x451fbbc, '080a02d008212091087c00a9c82602f0', 0x45392ec, 'f44fbea9fd7b01a9fd430091f30300aa'),
    'revoke': (72, 0x451d128, '080a02f008c13b91087c00a9e82602b0', 0x451d648, 'f44fbea9fd7b01a9fd430091f30300aa'),
    'moment_post': (416, 0x47280c0, '88fa01b008a11e91080000f91ffc04a9', 0x4741ea4, 'f4feff17fd7bbfa9fd030091f1feff97'),
    'moment_interaction': (40, 0x47284b4, '881602d00821019189fa01d029411191', 0x475c4c0, 'd4ffff17fd7bbfa9fd030091d1ffff97'),
    'moment_objectop': (64, 0x47285ec, '88fa01d008e125911ffc02a91f3800b9', 0x4763080, 'f44fbea9fd7b01a9fd430091f30300aa'),
    'moment_timeline': (152, 0x4728224, '88fa01b0086131911ffc04a9891602d0', 0x474c010, 'f44fbea9fd7b01a9fd430091f30300aa'),
    'moment_detail': (40, 0x4728184, '88fa01b008612291087c00a91f7c01a9', 0x47469d0, '88f901f008612291080000f9881502b0'),
}
for kind, (size, constructor, head, destructor, tail) in CODECS.items():
    ctor, dtor = kind + 'Constructor421', kind + 'Destructor421'
    FUNCTIONS[ctor], FUNCTIONS[dtor] = (constructor, head), (destructor, tail)
    REQUEST_TYPES[kind] = {'constructor': ctor, 'destructor': dtor, 'size': size}

SCENES = {'text': {'descriptor': 'descriptorText421', 'factory': 'factoryText421'}}
for kind, (descriptor, factory) in {
    'image': (0x289b114, 0x289b954), 'video': (0x28aedfc, 0x28af640),
    'voice': (0x318350c, 0x3183d60), 'sticker': (0x28e1354, 0x28e1ba0),
    'app_message': (0x285d3b4, 0x285dc18), 'revoke': (0x2c596ac, 0x2c59eec),
    'moment_post': (0x2f25d64, 0x2f265b0), 'moment_interaction': (0x2fdbeac, 0x2fdc6ec),
    'moment_objectop': (0x2f85b9c, 0x2f86410), 'moment_timeline': (0x2fd5b9c, 0x2fd6408),
    'moment_detail': (0x2fe1acc, 0x2fe230c),
}.items():
    desc, factory_name = kind + 'Descriptor421', kind + 'Factory421'
    FUNCTIONS[desc] = (descriptor, 'f44fbea9fd7b01a9fd430091f30308aa')
    FUNCTIONS[factory_name] = (factory, 'f657bda9f44f01a9fd7b02a9fd830091')
    SCENES[kind] = {'descriptor': desc, 'factory': factory_name}

# Independently located via each scene factory/constructor/vtable. Request
# serializer uses scene+0x78; the response member follows that request's size.
OBSERVER_OFFSETS = {
    'image': (0x289bb80, 0x289bc3c, 110),
    'video': (0x28af880, 0x28af93c, 149),
    'voice': (0x3183fc0, 0x318407c, 127),
    'sticker': (0x28e1e00, 0x28e1ebc, 175),
    'app_message': (0x285de80, 0x285df3c, 107),
    'revoke': (0x2c5a140, 0x2c5a1fc, 536),
    'moment_post': (0x2f26840, 0x2f268fc, 209),
    'moment_interaction': (0x2fdc940, 0x2fdc9fc, 213),
    'moment_objectop': (0x2f86680, 0x2f8673c, 218),
    'moment_timeline': (0x2fd6640, 0x2fd66fc, 211),
    'moment_detail': (0x2fe2540, 0x2fe25fc, 210),
}
OBSERVATIONS = {}
for kind, (serializer, response, command) in OBSERVER_OFFSETS.items():
    ser, resp = kind + 'Serialize421', kind + 'Response421'
    FUNCTIONS[ser] = (serializer, 'ff4301d1f65702a9f44f03a9fd7b04a9')
    FUNCTIONS[resp] = (response, 'f657bda9f44f01a9fd7b02a9fd830091')
    OBSERVATIONS[kind] = {'serialize': ser, 'response': resp, 'command_id': command}


def research_catalog():
    """Reviewed catalogs gated by verified capabilities or explicit selection.

    Catalog availability does not grant a verified capability. Message actions,
    Moments reads and writes still require explicit operation selection. Real-manager
    tests follow the separate offline lab stress test; fake-manager experiments
    must never execute in the logged-in candidate.
    """
    return {
        'observations': {k: dict(v) for k, v in OBSERVATIONS.items()},
        'mediaSubmits': {k: 'submitGeneric421' for k in ('image','video','voice','sticker')},
        'messageSubmits': {k: 'submitGeneric421' for k in ('app_message','revoke')},
        'momentSubmits': {k: 'submitGeneric421' for k in ('moment_post','moment_interaction','moment_objectop')},
        'readSubmits': {k: 'submitGeneric421' for k in ('moment_timeline','moment_detail')},
    }


def make_profile(app):
    """Construct a pinned local profile; no attachment or other side effects."""
    from pathlib import Path
    app = Path(app).resolve()
    return {'backend': BACKEND_ID, 'app': str(app),
            'corePath': str(app / 'Contents/Resources/wechat.dylib'),
            'build': BUILD, 'architecture': 'arm64', 'bundle_id': BUNDLE_ID,
            'sha256': CORE_SHA256, 'verified_capabilities': list(VERIFIED_CAPABILITIES),
            'completionHelper': {'path': str(app / 'Contents/Frameworks/libaumac_completion.dylib'),
                                 'sha256': HELPER_SHA256},
            'functions': {k: {'offset': v[0], 'head': v[1]} for k, v in FUNCTIONS.items()},
            'sceneCatalog421': {k: dict(v) for k, v in SCENES.items()},
            **research_catalog(),
            **transfer_421.catalog(BUNDLE_ID),
            'nativeResources': resources_421.catalog(app),
            'nativeDatabase': {
                'version': 3027002, 'allocationSize': 768,
                'magicOffset': 112, 'magic': 0xa029a697,
                'mutexTrySlot': 0x88b0588, 'mutexLeaveSlot': 0x88b0590,
                'exactContactLookupOnly': False,
                'schemaVersion': database_421.SCHEMA_VERSION,
                'schemas': {k: dict(v) for k,v in database_421.SCHEMAS.items()},
                'bridge': {'path': str(Path.home() / 'Library/Containers' / BUNDLE_ID /
                    'Data/Library/Caches/Wemac-auto/Native' /
                    ('database-gate-421-' + DATABASE_HELPER_SHA256[:12] + '.dylib')),
                    'sha256': DATABASE_HELPER_SHA256}},
            'requestTypes': {k: dict(v) for k, v in REQUEST_TYPES.items()}}


def validate(profile, mode):
    """Reject capability inflation before Frida import or process discovery."""
    if mode not in MODES:
        raise ValueError('Unsupported 270601 session mode')
    expected = make_profile(profile['app'])
    for key in ('backend', 'build', 'architecture', 'bundle_id', 'sha256',
                'functions', 'requestTypes', 'sceneCatalog421', 'verified_capabilities', 'completionHelper',
                'nativeDatabase', 'observations', 'mediaSubmits', 'messageSubmits', 'momentSubmits', 'readSubmits',
                'nativeFileUpload', 'nativeCdnDownload', 'nativeSnsUpload', 'nativeResources'):
        if profile.get(key) != expected[key]:
            raise ValueError('270601 backend manifest mismatch: ' + key)
