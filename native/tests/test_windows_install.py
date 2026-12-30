"""Real Windows launcher encoding and confined installation repair tests."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import install as tex_installer
import install_codex as codex_installer
import native_setup


class InstallerRepairTests(unittest.TestCase):
    @unittest.skipUnless(os.name == 'nt', 'Windows system code page')
    def test_installers_read_utf8_manifests_without_utf8_mode(self):
        for installer in (tex_installer, codex_installer):
            with self.subTest(host=installer.HOST_NAME):
                result = subprocess.run([sys.executable, '-X', 'utf8=0', installer.__file__],
                                        capture_output=True, timeout=10, check=True)
                prepared = json.loads(result.stdout)
                self.assertEqual(prepared['action'], 'prepared; no files changed')
                self.assertEqual(prepared['extensionId'], 'pffppbkokpnfafpechmlambifflkmbbn')

    def test_windows_audit_covers_every_installed_module(self):
        root = Path(__file__).resolve().parents[2]
        spec = importlib.util.spec_from_file_location('opt_installation_audit', root / 'scripts/windows-installation-audit.py')
        audit = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(audit)
        expected = {name: set(files) for name, _, files in audit.HOSTS}
        self.assertIn('antigravity_cli.py', expected[codex_installer.HOST_NAME])
        for installer, name in ((tex_installer, 'host.py'), (codex_installer, 'codex_host.py')):
            with self.subTest(host=installer.HOST_NAME), tempfile.TemporaryDirectory() as folder:
                with mock.patch.object(installer, 'registration'):
                    directory, _ = installer.install('a' * 32, root / 'native' / name, Path(folder).resolve())
                self.assertEqual({p.name for p in directory.glob('*.py')}, expected[installer.HOST_NAME])

    def test_missing_antigravity_module_preserves_existing_helper(self):
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(codex_installer, 'registration') as registry:
            home = Path(folder).resolve() / 'user'
            source = home.parent / 'codex_host.py'
            source.write_text('# existing helper\n')
            directory, _ = codex_installer.install('a' * 32, source, home)
            registry.reset_mock()
            for module in Path(__file__).resolve().parents[1].glob('*.py'):
                if module.name != 'antigravity_cli.py':
                    (source.parent / module.name).write_bytes(module.read_bytes())
            with self.assertRaisesRegex(ValueError, 'antigravity_cli[.]py'):
                codex_installer.install('a' * 32, source, home)
            registry.assert_not_called()
            self.assertEqual((directory / source.name).read_text(), '# existing helper\n')
            self.assertFalse((directory / 'api_provider.py').exists())

    def test_missing_manifest_still_removes_only_owned_registry_reference(self):
        for installer, name in ((tex_installer, 'host.py'), (codex_installer, 'codex_host.py')):
            with self.subTest(host=installer.HOST_NAME), tempfile.TemporaryDirectory() as folder:
                home = Path(folder).resolve() / 'user'
                source = Path(folder).resolve() / name
                source.write_text('# synthetic\n')
                with mock.patch.object(installer, 'registration') as registry:
                    directory, manifest = installer.install('a' * 32, source, home)
                    manifest.unlink()
                    registry.reset_mock()
                    installer.uninstall(home)
                    registry.assert_called_once_with(home, installer.HOST_NAME, manifest, remove=True)
                    self.assertFalse(directory.exists())

    @unittest.skipUnless(os.name == 'nt', 'Windows CMD encoding regression')
    def test_real_launcher_preserves_unicode_space_percent_and_binary_frames(self):
        with tempfile.TemporaryDirectory() as folder:
            directory = Path(folder).resolve() / '中文 spaced % marker & bang!'
            directory.mkdir()
            script = directory / 'host.py'
            script.write_text('import sys\nsys.stdout.buffer.write(sys.stdin.buffer.read())\n', encoding='utf-8')
            launch = directory / native_setup.LAUNCH_NAME
            launch.write_bytes(native_setup.launcher(directory, 'host.py'))
            data = b'\x1a\x00\r\n' + '中文😀'.encode('utf-8') + bytes(range(256))
            command = '"' + os.environ['COMSPEC'] + '" /d /s /c ""' + str(launch) + '""'
            result = subprocess.run(command, input=data,
                                    capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW, timeout=15)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout, data)


if __name__ == '__main__':
    unittest.main()
