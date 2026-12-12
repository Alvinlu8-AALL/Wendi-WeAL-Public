import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from cleanup_macos_validation import cleanup, MARKER


class CleanupBoundary(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / 'scratch'
        self.root.mkdir(mode=0o700)
        (self.root / MARKER).write_text(json.dumps({'schema': 1, 'kind': 'weal-validation-scratch'}))
        (self.root / 'fixture.bin').write_bytes(b'owned synthetic output')
        self.addCleanup(self.temp.cleanup)

    def run_cleanup(self, **kwargs):
        return cleanup(self.root, protected=kwargs.pop('protected', []),
                       active=kwargs.pop('active', []), **kwargs)

    def test_dry_run_and_removal_preserve_sibling_app_and_profile(self):
        app = Path(self.temp.name) / 'WeAL.app'
        profile = Path(self.temp.name) / 'WeALPublic'
        app.mkdir()
        profile.mkdir()
        (profile / 'key.enc').write_bytes(b'keep encrypted')
        self.assertFalse(self.run_cleanup(protected=[app, profile])['removed'])
        self.assertTrue(self.root.exists())
        self.assertTrue(self.run_cleanup(protected=[app, profile], execute=True)['removed'])
        self.assertTrue(app.exists())
        self.assertEqual((profile / 'key.enc').read_bytes(), b'keep encrypted')

    def test_active_dependency_inside_root_blocks_cleanup(self):
        for dependency in [self.root, self.root / 'fixture.bin']:
            with self.assertRaises(ValueError):
                self.run_cleanup(active=[dependency], execute=True)
        self.assertTrue(self.root.exists())

    def test_open_root_or_parent_directory_does_not_protect_every_child(self):
        self.assertTrue(self.run_cleanup(active=[Path('/'), self.root.parent],
                                         execute=True)['removed'])

    def test_config_reference_and_ancestor_are_protected(self):
        for protected in [self.root / 'source.app', self.root.parent]:
            with self.assertRaises(ValueError):
                self.run_cleanup(protected=[protected], execute=True)

    def test_new_runtime_dependency_or_config_reference_stops_deletion(self):
        for reference in ('production_paths', 'running_files'):
            with patch('cleanup_macos_validation.'+reference, side_effect=[[], [self.root/'fixture.bin']]):
                kwargs={'active':[]} if reference=='production_paths' else {'protected':[]}
                with self.assertRaises(ValueError):
                    cleanup(self.root,execute=True,**kwargs)
            self.assertTrue((self.root/'fixture.bin').exists())

    def test_link_cannot_redirect_cleanup(self):
        outside = Path(self.temp.name) / 'production'
        outside.mkdir()
        (outside / 'key.enc').write_bytes(b'keep')
        (self.root / 'link').symlink_to(outside, target_is_directory=True)
        with self.assertRaises(ValueError):
            self.run_cleanup(execute=True)
        self.assertEqual((outside / 'key.enc').read_bytes(), b'keep')

    def test_unmarked_or_application_trees_are_rejected(self):
        (self.root / MARKER).unlink()
        with self.assertRaises(ValueError):
            self.run_cleanup(execute=True)
        (self.root / MARKER).write_text(json.dumps({'schema': 1, 'kind': 'weal-validation-scratch'}))
        (self.root / 'WeChat.app').mkdir()
        with self.assertRaises(ValueError):
            self.run_cleanup(execute=True)


if __name__ == '__main__':
    unittest.main()
