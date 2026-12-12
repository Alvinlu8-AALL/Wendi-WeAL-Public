"""Regression: repository metadata must never enter distribution archives."""
import tempfile,unittest,zipfile,re
from pathlib import Path
from finalize_release import archive,release_files,check_portable
from scan_release import scan
from build_macos import ROOT,app_sources

class ReleaseBoundaries(unittest.TestCase):
 def test_public_html_scripts_survive_payload_selection(self):
  for part in ('dashboard','weal'):
   payload=dict(app_sources(part))
   html=payload['index.html'].decode()
   for script in re.findall(r'<script[^>]+src=["\x27]([^"\x27]+)',html):
    self.assertIn(script,payload,(part,script))
  payload=dict(app_sources('weal'))
  for script in ('interface-mode.js','mac/conversation-scope.cjs','mac/wendi-grant.cjs'):
   self.assertIn(script,payload)
 def test_vcs_metadata_excluded_everywhere(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d)/'source';root.mkdir()
   (root/'README.md').write_text('public',encoding='utf-8')
   for part in ('.git','nested/.git','.svn','__pycache__'):
    folder=root/part;folder.mkdir(parents=True)
    (folder/'config').write_text('local metadata must not be shipped',encoding='utf-8')
   (root/'nested/module').mkdir();(root/'nested/module/.git').write_text('gitdir: private-location')
   expected=['README.md']
   self.assertEqual(sorted(p.relative_to(root).as_posix() for p in release_files(root)),expected)
   self.assertEqual([r['path'] for r in scan(root)['manifest']],expected)
   target=Path(d)/'source.zip';archive(root,target)
   with zipfile.ZipFile(target) as z:self.assertEqual(z.namelist(),expected)
 def test_archive_never_overwrites(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d)/'source';root.mkdir();out=Path(d)/'existing.zip';out.write_bytes(b'keep')
   with self.assertRaises(ValueError):archive(root,out)
   self.assertEqual(out.read_bytes(),b'keep')
 def test_missing_embedded_stdlib_blocks_packaging(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);runtime=root/'温迪公开版/resources/app/wechat-native/runtime';runtime.mkdir(parents=True)
   (runtime/'python313._pth').write_text('python313.zip\n.\n')
   with self.assertRaises(ValueError):check_portable(root)
 def test_optional_video_runtime_cannot_silently_reenter(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);(root/'温迪公开版/resources/app/video/runtime-libs/av.libs').mkdir(parents=True)
   with self.assertRaises(ValueError):check_portable(root)

if __name__=='__main__':unittest.main()
