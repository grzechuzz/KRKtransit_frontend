import contextlib
from functools import partial
import http.server
import io
import json
import os
from pathlib import Path
import sys
import tarfile
import tempfile
import ssl
import subprocess
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import frontend


REPOSITORY = 'example/frontend'
TAG = 'v0.1.0-rc.1'
COMMIT = 'a' * 40


def archive(entries):
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode='w:gz') as bundle:
        for name, value in entries:
            member = tarfile.TarInfo(name)
            if value in (tarfile.SYMTYPE, tarfile.LNKTYPE, tarfile.CHRTYPE):
                member.type = value
                member.linkname = 'index.html'
                bundle.addfile(member)
            else:
                member.size = len(value)
                bundle.addfile(member, io.BytesIO(value))
    return stream.getvalue()


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.dist = self.root / 'dist'
        self.dist.mkdir()
        (self.dist / 'index.html').write_text('<html>frontend</html>')
        (self.dist / 'assets').mkdir()
        (self.dist / 'assets' / 'app-123.js').write_text('app')
        self.output = self.root / 'output'
        self.environment = dict(GITHUB_REPOSITORY=REPOSITORY, RELEASE_TAG=TAG, GITHUB_SHA=COMMIT)

    def package(self):
        with patch.dict(os.environ, self.environment):
            frontend.package(self.dist, self.output)
        return json.loads((self.output / 'frontend.json').read_text())

    def test_package_round_trip_preserves_only_built_files(self):
        value = self.package()
        data = (self.output / 'frontend.tar.gz').read_bytes()
        frontend.verified_archive(data, value)
        destination = self.root / 'unpacked'
        destination.mkdir()
        frontend.unpack(data, destination)
        self.assertEqual(value['content_sha256'], frontend.content_digest(destination))
        self.assertEqual((self.dist / 'index.html').read_bytes(), (destination / 'index.html').read_bytes())
        self.assertEqual({'index.html', 'assets/app-123.js'},
                         {p.relative_to(destination).as_posix() for p in destination.rglob('*') if p.is_file()})

    def test_content_digest_is_independent_of_timestamps(self):
        before = frontend.content_digest(self.dist)
        os.utime(self.dist / 'index.html', (1, 1))
        self.assertEqual(before, frontend.content_digest(self.dist))
        (self.dist / 'index.html').write_text('changed')
        self.assertNotEqual(before, frontend.content_digest(self.dist))

    def test_package_rejects_links_and_missing_index(self):
        (self.dist / 'link').symlink_to(self.dist / 'index.html')
        with self.assertRaises(ValueError):
            self.package()
        (self.dist / 'link').unlink()
        (self.dist / 'index.html').unlink()
        with self.assertRaises(ValueError):
            self.package()

    def test_bad_installation_hostname_leaves_no_account_or_directories(self):
        installation = self.root / 'installation'
        public_key = self.root / 'deploy.pub'
        public_key.write_text('ssh-ed25519 AAAA test-key\n')
        arguments = SimpleNamespace(repository=REPOSITORY, hostname='wrong.invalid',
                                    web_root=self.dist, public_key=public_key)
        with patch.object(frontend, 'require_root'), patch.object(frontend.os, 'umask'), \
                patch.object(frontend, 'CONFIG', installation / 'etc' / 'config.json'), \
                patch.object(frontend, 'INSTALL', installation / 'opt'), \
                patch.object(frontend, 'STATE', installation / 'state'), \
                patch.object(frontend.pwd, 'getpwnam', side_effect=KeyError('Account does not exist')), \
                patch.object(frontend, 'probe', side_effect=RuntimeError('Hostname check failed')) as probe, \
                patch.object(frontend.subprocess, 'run', side_effect=AssertionError('Must not create an account')) as mutation:
            for _ in range(2):
                with self.assertRaisesRegex(RuntimeError, 'Hostname check failed'):
                    frontend.install(arguments)
            self.assertEqual(2, probe.call_count)
            mutation.assert_not_called()
        self.assertFalse(installation.exists())

    def test_manifest_rejects_changed_identity_fields_and_invalid_values(self):
        original = self.package()
        for name, value in [('version', 'v9.0.0'), ('repository', 'other/frontend'), ('format', 2), ('format', True),
                            ('commit', 'main'), ('archive_sha256', 'bad'), ('content_sha256', 'bad'),
                            ('archive_bytes', True), ('archive_bytes', 0), ('archive_bytes', frontend.MAX_ARCHIVE + 1)]:
            with self.subTest(field=name), self.assertRaises(ValueError):
                frontend.parse_manifest(json.dumps({**original, name: value}).encode(), TAG, REPOSITORY)
        with self.assertRaises(ValueError):
            frontend.parse_manifest(json.dumps({**original, 'extra': 1}).encode(), TAG, REPOSITORY)

    def test_archive_checksum_and_size_must_match(self):
        value = self.package()
        data = (self.output / 'frontend.tar.gz').read_bytes()
        for changed in (data + b'x', b'x' + data[1:]):
            with self.assertRaises(ValueError):
                frontend.verified_archive(changed, value)

    def test_extraction_rejects_escape_paths_links_devices_duplicates_and_oversize(self):
        cases = [[('../outside', b'x')], [('/outside', b'x')], [('a/../../outside', b'x')],
                 [('a\\outside', b'x')], [('.env', b'x')], [('link', tarfile.SYMTYPE)],
                 [('link', tarfile.LNKTYPE)], [('device', tarfile.CHRTYPE)],
                 [('index.html', b'first'), ('index.html', b'second')]]
        for entries in cases:
            with self.subTest(entries=entries), self.assertRaises(ValueError):
                frontend.unpack(archive([('index.html', b'index'), *entries]), self.root / 'rejected')
        self.assertFalse((self.root / 'rejected').exists())
        with patch.object(frontend, 'MAX_EXPANDED', 2), self.assertRaises(ValueError):
            frontend.unpack(archive([('index.html', b'large')]), self.root / 'rejected')

    def test_ci_requires_latest_push_run_for_exact_main_commit(self):
        success = dict(id=1, head_sha=COMMIT, head_branch='main', event='push',
                       path='.github/workflows/ci.yml', status='completed', conclusion='success')
        self.assertTrue(frontend.successful_ci([success], COMMIT))
        for field, value in [('head_sha', 'b' * 40), ('head_branch', 'feature'), ('event', 'pull_request'),
                             ('path', '.github/workflows/other.yml'), ('status', 'in_progress')]:
            with self.subTest(field=field):
                self.assertFalse(frontend.successful_ci([{**success, field: value}], COMMIT))
        with self.assertRaises(ValueError):
            frontend.successful_ci([success, {**success, 'id': 2, 'conclusion': 'cancelled'}], COMMIT)

    def test_fetch_requires_published_matching_assets_tag_ancestry_and_ci(self):
        value = self.package()
        manifest = (self.output / 'frontend.json').read_bytes()
        metadata = dict(tag_name=TAG, draft=False, published_at='2026-01-01', assets=[
            dict(name='frontend.json', digest='sha256:' + frontend.sha256(manifest)),
            dict(name='frontend.tar.gz', digest='sha256:' + value['archive_sha256'])])
        with patch.object(frontend, 'github', return_value=metadata), \
                patch.object(frontend, 'request', return_value=manifest), \
                patch.object(frontend, 'tag_commit', return_value=COMMIT), \
                patch.object(frontend, 'require_main') as main, patch.object(frontend, 'require_ci') as ci:
            found, url = frontend.fetch_release(REPOSITORY, TAG)
            self.assertEqual(value, found)
            self.assertTrue(url.endswith('/frontend.tar.gz'))
            main.assert_called_once_with(REPOSITORY, COMMIT)
            ci.assert_called_once_with(REPOSITORY, COMMIT)
            metadata['draft'] = True
            with self.assertRaises(ValueError):
                frontend.fetch_release(REPOSITORY, TAG)

    def test_fetch_rejects_asset_digest_and_tag_mismatches(self):
        value = self.package()
        manifest = (self.output / 'frontend.json').read_bytes()
        metadata = dict(tag_name=TAG, draft=False, published_at='2026-01-01', assets=[
            dict(name='frontend.json', digest='sha256:' + frontend.sha256(manifest)),
            dict(name='frontend.tar.gz', digest='sha256:' + value['archive_sha256'])])
        with patch.object(frontend, 'github', return_value=metadata), \
                patch.object(frontend, 'request', return_value=manifest + b' '), self.assertRaises(ValueError):
            frontend.fetch_release(REPOSITORY, TAG)
        with patch.object(frontend, 'github', return_value=metadata), \
                patch.object(frontend, 'request', return_value=manifest), \
                patch.object(frontend, 'tag_commit', return_value='b' * 40), self.assertRaises(ValueError):
            frontend.fetch_release(REPOSITORY, TAG)

    def test_release_guard_refuses_existing_assets_and_nonrelease_events(self):
        event_path = self.root / 'event.json'
        event = dict(action='published', release=dict(id=1, tag_name=TAG, draft=False))
        metadata = dict(tag_name=TAG, draft=False, published_at='2026-01-01', assets=[])
        environment = {**self.environment, 'GH_TOKEN': 'test-token', 'GITHUB_EVENT_PATH': str(event_path)}
        event_path.write_text(json.dumps(event))
        with patch.dict(os.environ, environment), \
                patch.object(frontend.subprocess, 'run', return_value=SimpleNamespace(stdout=COMMIT)), \
                patch.object(frontend, 'tag_commit', return_value=COMMIT), \
                patch.object(frontend, 'github', return_value=metadata), \
                patch.object(frontend, 'require_main') as main, patch.object(frontend, 'require_ci') as ci, \
                contextlib.redirect_stdout(io.StringIO()):
            frontend.guard(0)
            main.assert_called_once()
            ci.assert_called_once()
            metadata['assets'] = [dict(name='frontend.tar.gz')]
            with self.assertRaises(ValueError):
                frontend.guard(0)
            metadata['assets'] = []
            metadata['immutable'] = True
            with self.assertRaises(ValueError):
                frontend.guard(0)
            metadata.pop('immutable')
            event['action'] = 'edited'
            event_path.write_text(json.dumps(event))
            with self.assertRaises(ValueError):
                frontend.guard(0)

    def test_redirects_require_https_and_drop_tokens_when_hosts_change(self):
        request = frontend.Request('https://api.github.com/resource', headers={'Authorization': 'Bearer test-token'})
        handler = frontend.SecureRedirect()
        with self.assertRaises(ValueError):
            handler.redirect_request(request, None, 302, 'Found', {}, 'http://example.invalid/resource')
        redirected = handler.redirect_request(request, None, 302, 'Found', {}, 'https://example.invalid/resource')
        self.assertFalse(redirected.has_header('Authorization'))
        with self.assertRaises(ValueError):
            frontend.request('http://example.invalid/resource', 100)
        with self.assertRaises(ValueError):
            frontend.request('https://example.invalid/resource', 100, 'test-token')


class DeploymentTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.state = self.root / 'state'
        (self.state / 'releases').mkdir(parents=True)
        self.old = self.state / 'releases' / ('a' * 32) / 'dist'
        self.old.mkdir(parents=True)
        (self.old / 'index.html').write_text('old frontend')
        frontend.write_json(self.old.parent / 'record.json', dict(version=TAG, content_sha256=frontend.content_digest(self.old)))
        frontend.atomic_link(self.state / 'current', str(self.old.relative_to(self.state)))
        self.web_root = self.root / 'web'
        self.web_root.symlink_to(self.state / 'current')
        self.config = dict(state=str(self.state), web_root=str(self.web_root), hostname='example.invalid', repository=REPOSITORY)
        self.probes = []
        self.deployment = frontend.Deployment(self.config, self.probe)
        self.output = io.StringIO()
        self.addCleanup(patch.stopall)
        patch('sys.stdout', self.output).start()

    def probe(self, config, directory):
        self.assertEqual(directory.resolve(), self.web_root.resolve())
        self.probes.append((directory / 'index.html').read_text())

    def candidate(self):
        data = archive([('index.html', b'new frontend'), ('assets/new-123.js', b'new JavaScript')])
        source = self.root / 'source'
        source.mkdir()
        frontend.unpack(data, source)
        value = dict(format=1, repository=REPOSITORY, version='v0.1.0-rc.2', commit=COMMIT,
                     archive_bytes=len(data), archive_sha256=frontend.sha256(data), content_sha256=frontend.content_digest(source))
        patch.object(frontend, 'fetch_release', return_value=(value, 'https://example.invalid/bundle')).start()
        patch.object(frontend, 'request', return_value=data).start()
        return value

    def test_plan_makes_no_release_or_pointer_changes(self):
        value = self.candidate()
        before = set((self.state / 'releases').iterdir())
        self.deployment.run('plan', value['version'])
        self.assertEqual(before, set((self.state / 'releases').iterdir()))
        self.assertEqual(self.old, self.web_root.resolve())
        self.assertFalse((self.state / 'pending.json').exists())
        self.assertTrue(json.loads(self.output.getvalue())['content_changed'])

    def test_deploy_and_repeated_rollback_switch_current_and_previous(self):
        value = self.candidate()
        self.deployment.run('deploy', value['version'])
        self.assertEqual('new frontend', (self.web_root / 'index.html').read_text())
        self.assertEqual(self.old, self.deployment.bundle('previous'))
        self.deployment.run('rollback')
        self.assertEqual('old frontend', (self.web_root / 'index.html').read_text())
        self.deployment.run('rollback')
        self.assertEqual('new frontend', (self.web_root / 'index.html').read_text())
        self.assertEqual(['new frontend', 'old frontend', 'new frontend'], self.probes)
        self.assertFalse((self.state / 'pending.json').exists())

    def test_repeated_deploy_is_refused_without_losing_the_previous_release(self):
        value = self.candidate()
        self.deployment.run('deploy', value['version'])
        current = self.deployment.bundle('current')
        previous = self.deployment.bundle('previous')
        bundles = set((self.state / 'releases').iterdir())
        with patch.object(frontend, 'fetch_release', side_effect=AssertionError('Must not fetch again')), \
                patch.object(frontend, 'request', side_effect=AssertionError('Must not download again')), \
                self.assertRaisesRegex(RuntimeError, 'already active'):
            self.deployment.run('deploy', value['version'])
        self.assertEqual(current, self.deployment.bundle('current'))
        self.assertEqual(previous, self.deployment.bundle('previous'))
        self.assertEqual(bundles, set((self.state / 'releases').iterdir()))
        self.assertFalse((self.state / 'pending.json').exists())
        self.deployment.run('rollback')
        self.assertEqual(self.old, self.web_root.resolve())

    def test_new_release_tag_with_identical_files_can_be_deployed_and_rolled_back(self):
        value = self.candidate()
        self.deployment.run('deploy', value['version'])
        previous = self.deployment.bundle('current')
        next_release = {**value, 'version': 'v0.1.0-rc.3'}
        with patch.object(frontend, 'fetch_release', return_value=(next_release, 'https://example.invalid/bundle')):
            self.deployment.run('plan', next_release['version'])
            self.assertIn('"content_changed": false', self.output.getvalue())
            self.deployment.run('deploy', next_release['version'])
        self.assertEqual(previous, self.deployment.bundle('previous'))
        self.deployment.run('rollback')
        self.assertEqual(previous, self.web_root.resolve())

    def test_failed_probe_restores_the_original_frontend(self):
        value = self.candidate()
        def fail_new(config, directory):
            if directory != self.old:
                raise RuntimeError('Unhealthy frontend')
            self.probe(config, directory)
        self.deployment.probe_files = fail_new
        with self.assertRaises(RuntimeError):
            self.deployment.run('deploy', value['version'])
        self.assertEqual(self.old, self.web_root.resolve())
        self.assertFalse((self.state / 'pending.json').exists())

    def test_failed_recovery_retains_pending_and_blocks_new_operations(self):
        value = self.candidate()
        self.deployment.probe_files = lambda *_: (_ for _ in ()).throw(RuntimeError('Unavailable'))
        with self.assertRaises(RuntimeError):
            self.deployment.run('deploy', value['version'])
        self.assertTrue((self.state / 'pending.json').exists())
        with self.assertRaises(RuntimeError):
            self.deployment.run('rollback')
        self.deployment.run('status')
        self.assertIn('"healthy": false', self.output.getvalue())

    def test_changed_web_root_blocks_deploy(self):
        self.web_root.unlink()
        self.web_root.mkdir()
        with self.assertRaises(RuntimeError):
            self.deployment.run('deploy', TAG)

    def test_corrupt_archive_never_changes_the_active_frontend(self):
        value = self.candidate()
        with patch.object(frontend, 'request', return_value=b'bad'), self.assertRaises(ValueError):
            self.deployment.run('deploy', value['version'])
        self.assertEqual(self.old, self.web_root.resolve())

    def test_low_disk_blocks_new_deploy_but_not_status(self):
        value = self.candidate()
        with patch.object(frontend.shutil, 'disk_usage', return_value=SimpleNamespace(free=0)), \
                self.assertRaises(RuntimeError):
            self.deployment.run('deploy', value['version'])
        self.assertEqual(self.old, self.web_root.resolve())
        self.assertFalse((self.state / 'pending.json').exists())
        self.deployment.run('status')

    def test_concurrent_operations_are_rejected(self):
        with frontend.deployment_lock(self.state), self.assertRaises(RuntimeError):
            self.deployment.run('status')

    def test_shared_assets_keep_older_browser_assets_and_reject_collisions(self):
        (self.old / 'assets').mkdir()
        (self.old / 'assets' / 'old.js').write_text('old asset')
        frontend.shared_assets(self.old, self.state)
        value = self.candidate()
        self.deployment.run('deploy', value['version'])
        self.assertEqual('old asset', (self.web_root / 'assets' / 'old.js').read_text())
        self.assertEqual('new JavaScript', (self.old / 'assets' / 'new-123.js').read_text())
        conflicting = self.root / 'conflicting'
        (conflicting / 'assets').mkdir(parents=True)
        (conflicting / 'assets' / 'old.js').write_text('different asset')
        with self.assertRaises(ValueError):
            frontend.shared_assets(conflicting, self.state)
        self.assertEqual('old asset', (self.old / 'assets' / 'old.js').read_text())

    def test_installation_directory_exchange_is_atomic_and_reversible(self):
        original = self.root / 'original'
        original.mkdir()
        (original / 'index.html').write_text('original')
        replacement = self.root / 'replacement'
        replacement.symlink_to(self.old)
        frontend.exchange_paths(original, replacement)
        self.assertTrue(original.is_symlink())
        self.assertEqual('original', (replacement / 'index.html').read_text())
        frontend.exchange_paths(original, replacement)
        self.assertFalse(original.is_symlink())
        self.assertEqual('original', (original / 'index.html').read_text())

    def test_rollback_skips_release_network_and_disk_checks(self):
        previous = self.state / 'releases' / ('b' * 32) / 'dist'
        previous.mkdir(parents=True)
        (previous / 'index.html').write_text('previous')
        frontend.write_json(previous.parent / 'record.json', dict(version='v0.0.1'))
        frontend.atomic_link(self.state / 'previous', str(previous.relative_to(self.state)))
        with patch.object(frontend, 'fetch_release', side_effect=AssertionError('Network')), \
                patch.object(frontend.shutil, 'disk_usage', side_effect=AssertionError('Disk')):
            self.deployment.run('rollback')
        self.assertEqual(previous, self.web_root.resolve())

    def test_invalid_operation_tags_are_rejected(self):
        for operation, tag in [('shell', ''), ('deploy', 'main'), ('deploy', 'v1.0.0;id'),
                               ('rollback', TAG), ('status', TAG)]:
            with self.subTest(operation=operation, tag=tag), self.assertRaises(ValueError):
                self.deployment.run(operation, tag)


class SshTests(unittest.TestCase):
    def test_client_pins_host_and_identity_without_printing_or_retaining_the_key(self):
        environment = dict(DEPLOY_HOST='example.invalid', DEPLOY_USER=frontend.ACCOUNT, DEPLOY_PORT='22',
                           DEPLOY_HOST_KEY='ssh-ed25519 AAAA',
                           DEPLOY_SSH_KEY='-----BEGIN OPENSSH PRIVATE KEY-----\ntest-key\n-----END OPENSSH PRIVATE KEY-----')
        def verify(arguments, **kwargs):
            identity = Path(arguments[arguments.index('-i') + 1])
            self.assertEqual(0o600, identity.stat().st_mode & 0o777)
            self.assertEqual(environment['DEPLOY_SSH_KEY'] + '\n', identity.read_text())
            self.assertIn('StrictHostKeyChecking=yes', arguments)
            self.assertIn('IdentitiesOnly=yes', arguments)
            self.assertEqual('plan ' + TAG, arguments[-1])
            self.assertNotIn(environment['DEPLOY_SSH_KEY'], arguments)
            self.identity = identity
        with patch.object(frontend.subprocess, 'run', side_effect=verify):
            frontend.ssh_client('plan', TAG, environment)
        self.assertFalse(self.identity.exists())

    def test_ssh_entrypoint_rejects_shells_options_and_extra_arguments(self):
        for command in ('', 'sh', 'status; id', 'deploy v1.0.0 extra', 'status v1.0.0', 'deploy $(id)'):
            with self.subTest(command=command), patch.dict(os.environ, SSH_ORIGINAL_COMMAND=command), \
                    patch.object(frontend.subprocess, 'run', side_effect=AssertionError('Must not execute')), \
                    self.assertRaises(ValueError):
                frontend.dispatch_ssh()


class ProbeTests(unittest.TestCase):
    def test_https_probe_checks_the_active_index_and_assets_over_loopback(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            directory = root / 'dist'
            (directory / 'assets').mkdir(parents=True)
            (directory / 'index.html').write_text('<html><script src="/assets/app-123.js"></script></html>')
            (directory / 'assets' / 'app-123.js').write_text('app')
            certificate, key = root / 'cert.pem', root / 'key.pem'
            subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
                            '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost',
                            '-keyout', str(key), '-out', str(certificate)],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True)
            class Handler(http.server.SimpleHTTPRequestHandler):
                def log_message(self, *_):
                    pass
            server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=directory))
            context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
            context.load_cert_chain(certificate, key)
            server.socket = context.wrap_socket(server.socket, server_side=True)
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            create_connection = frontend.socket.create_connection
            verified_context = ssl.create_default_context(cafile=str(certificate))
            try:
                with patch.object(frontend.socket, 'create_connection',
                                  side_effect=lambda _address, timeout: create_connection(('127.0.0.1', server.server_port), timeout)), \
                        patch.object(frontend.ssl, 'create_default_context', return_value=verified_context):
                    frontend.probe(dict(hostname='localhost'), directory)
                    different = root / 'different'
                    different.mkdir()
                    (different / 'index.html').write_text('different frontend')
                    with self.assertRaises(RuntimeError):
                        frontend.probe(dict(hostname='localhost'), different)
            finally:
                server.shutdown()
                server.server_close()
                worker.join(timeout=5)


if __name__ == '__main__':
    unittest.main()
