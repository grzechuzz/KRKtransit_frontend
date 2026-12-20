#!/usr/bin/env python3
import argparse
from contextlib import contextmanager
import ctypes
import fcntl
import hashlib
import http.client
import io
import json
import os
from pathlib import Path, PurePosixPath
import pwd
import re
import shlex
import shutil
import socket
import ssl
import subprocess
import sys
import tarfile
import tempfile
import time
from urllib.parse import quote, urlencode, urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener
import uuid


TAG_PATTERN = r'v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?'
REPOSITORY_PATTERN = r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+'
SHA_PATTERN = r'[a-f0-9]{40}'
HASH_PATTERN = r'[a-f0-9]{64}'
ASSETS = ('frontend.json', 'frontend.tar.gz')
MAX_ARCHIVE = 64 * 1024 * 1024
MAX_EXPANDED = 128 * 1024 * 1024
INSTALL = Path('/opt/krktransit-frontend')
CONFIG = Path('/etc/krktransit-frontend/config.json')
STATE = Path('/var/lib/krktransit-frontend')
ACCOUNT = 'krktransit-frontend'


def checked(value, pattern, description):
    if not isinstance(value, str) or len(value) > 256 or not re.fullmatch(pattern, value):
        raise ValueError(f'Invalid {description}.')
    return value


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def atomic_write(path, data, mode=0o644):
    descriptor, name = tempfile.mkstemp(dir=path.parent, prefix='.' + path.name)
    temporary = Path(name)
    try:
        with os.fdopen(descriptor, 'wb') as stream:
            os.fchmod(stream.fileno(), mode)
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def write_json(path, value):
    atomic_write(path, (json.dumps(value, sort_keys=True) + '\n').encode())


def atomic_link(path, target):
    temporary = path.parent / ('.link-' + uuid.uuid4().hex)
    try:
        temporary.symlink_to(target)
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


@contextmanager
def deployment_lock(state):
    with (state / 'operation.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise RuntimeError('Another frontend operation is running.') from error
        yield


class SecureRedirect(HTTPRedirectHandler):
    def redirect_request(self, original, response, code, message, headers, url):
        if urlparse(url).scheme != 'https':
            raise ValueError('GitHub responses must not redirect away from HTTPS.')
        redirected = super().redirect_request(original, response, code, message, headers, url)
        if redirected and urlparse(original.full_url).netloc != urlparse(url).netloc:
            redirected.remove_header('Authorization')
        return redirected


def request(url, limit, token=None):
    if urlparse(url).scheme != 'https':
        raise ValueError('GitHub requests must use HTTPS.')
    headers = {'User-Agent': 'krktransit-frontend', 'Accept': 'application/vnd.github+json'}
    if token:
        if not url.startswith('https://api.github.com/'):
            raise ValueError('GitHub credentials may only be sent to the GitHub API.')
        headers['Authorization'] = 'Bearer ' + token
    with build_opener(SecureRedirect()).open(Request(url, headers=headers), timeout=30) as response:
        if not response.url.startswith('https://'):
            raise ValueError('A GitHub response redirected away from HTTPS.')
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError('GitHub response exceeds the size limit.')
    return data


def github(repository, path, token=None, **query):
    checked(repository, REPOSITORY_PATTERN, 'repository')
    url = f'https://api.github.com/repos/{repository}/{path}'
    if query:
        url += '?' + urlencode(query)
    return json.loads(request(url, 4 * 1024 * 1024, token))


def tag_commit(repository, tag, token=None):
    checked(tag, TAG_PATTERN, 'release tag')
    reference = github(repository, 'git/ref/tags/' + quote(tag, safe=''), token)['object']
    for _ in range(5):
        checked(reference['sha'], SHA_PATTERN, 'tag object')
        if reference['type'] == 'commit':
            return reference['sha']
        if reference['type'] != 'tag':
            break
        reference = github(repository, 'git/tags/' + reference['sha'], token)['object']
    raise ValueError('Release tag does not identify a commit.')


def require_main(repository, commit, token=None):
    comparison = github(repository, f'compare/{commit}...main', token)
    if comparison.get('status') not in {'ahead', 'identical'}:
        raise ValueError('Release commit is not part of main.')


def successful_ci(runs, commit):
    matching = [run for run in runs if run.get('head_sha') == commit and run.get('event') == 'push'
                and run.get('head_branch') == 'main' and run.get('path') == '.github/workflows/ci.yml']
    if not matching:
        return False
    latest = max(matching, key=lambda run: (run['id'], run.get('run_attempt', 1)))
    if latest.get('status') != 'completed':
        return False
    if latest.get('conclusion') != 'success':
        raise ValueError('Main CI for this release commit did not succeed.')
    return True


def require_ci(repository, commit, token=None, timeout=0):
    deadline = time.monotonic() + timeout
    while True:
        runs = github(repository, 'actions/workflows/ci.yml/runs', token,
                      event='push', branch='main', head_sha=commit, per_page=100)['workflow_runs']
        if successful_ci(runs, commit):
            return
        if time.monotonic() >= deadline:
            raise ValueError('Successful main CI is required for the exact release commit.')
        print('Waiting for main CI for the exact release commit.', flush=True)
        time.sleep(min(15, max(0, deadline - time.monotonic())))


def guard(timeout):
    repository = checked(os.environ['GITHUB_REPOSITORY'], REPOSITORY_PATTERN, 'repository')
    tag = checked(os.environ['RELEASE_TAG'], TAG_PATTERN, 'release tag')
    commit = checked(os.environ['GITHUB_SHA'], SHA_PATTERN, 'release commit')
    token = os.environ['GH_TOKEN']
    event = json.loads(Path(os.environ['GITHUB_EVENT_PATH']).read_text())
    release = event['release']
    if event.get('action') != 'published' or release.get('draft') or release.get('tag_name') != tag:
        raise ValueError('Only a matching published release can publish a frontend bundle.')
    head = subprocess.run(['git', 'rev-parse', 'HEAD'], text=True, capture_output=True, check=True).stdout.strip()
    if head != commit or tag_commit(repository, tag, token) != commit:
        raise ValueError('Checkout, release event and tag identify different commits.')
    current = github(repository, f'releases/{int(release["id"])}', token)
    if current.get('draft') or current.get('tag_name') != tag or not current.get('published_at'):
        raise ValueError('Release metadata changed.')
    if current.get('immutable') or any(asset['name'] in ASSETS for asset in current['assets']):
        raise ValueError('Refusing to overwrite a published bundle; publish a new release instead.')
    require_main(repository, commit, token)
    require_ci(repository, commit, token, timeout)
    print(f'Main CI passed for {tag} at {commit}.')


def parse_manifest(data, tag, repository):
    checked(tag, TAG_PATTERN, 'release tag')
    checked(repository, REPOSITORY_PATTERN, 'repository')
    if len(data) > 16384:
        raise ValueError('Frontend manifest is too large.')
    value = json.loads(data)
    fields = {'format', 'repository', 'version', 'commit', 'archive_sha256', 'archive_bytes', 'content_sha256'}
    if not isinstance(value, dict) or value.keys() != fields or type(value['format']) is not int or value['format'] != 1:
        raise ValueError('Unexpected frontend manifest format.')
    if value['version'] != tag or value['repository'] != repository:
        raise ValueError('Frontend manifest belongs to a different release or repository.')
    checked(value['version'], TAG_PATTERN, 'release tag')
    checked(value['commit'], SHA_PATTERN, 'release commit')
    checked(value['archive_sha256'], HASH_PATTERN, 'archive digest')
    checked(value['content_sha256'], HASH_PATTERN, 'frontend content digest')
    if type(value['archive_bytes']) is not int or not 0 < value['archive_bytes'] <= MAX_ARCHIVE:
        raise ValueError('Invalid frontend archive size.')
    return value


def safe_path(name):
    path = PurePosixPath(name)
    if (not name or name.startswith('/') or '\\' in name or '\x00' in name
            or any(part in {'', '.', '..'} for part in name.split('/'))
            or any(part.startswith('.') for part in path.parts)):
        raise ValueError('Unsafe frontend archive path.')
    return path


def archive_members(archive):
    members, names, size = [], set(), 0
    for member in archive:
        path = safe_path(member.name.rstrip('/') if member.isdir() else member.name)
        if path in names or not (member.isfile() or member.isdir()):
            raise ValueError('Frontend archives must contain unique regular files and directories.')
        if member.mode & 0o7000 or member.sparse is not None:
            raise ValueError('Special file modes and sparse files are not allowed.')
        names.add(path)
        size += member.size
        if size > MAX_EXPANDED or len(members) >= 10000:
            raise ValueError('Frontend archive expands beyond the limit.')
        members.append(member)
    if not any(member.name == 'index.html' and member.isfile() and member.size for member in members):
        raise ValueError('Frontend archive requires a nonempty index.html.')
    return members


def unpack(data, destination):
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as archive:
        members = archive_members(archive)
        for member in members:
            path = destination.joinpath(*safe_path(member.name.rstrip('/')).parts)
            if member.isdir():
                path.mkdir(parents=True, exist_ok=True, mode=0o755)
            else:
                path.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
                with archive.extractfile(member) as source, path.open('xb') as target:
                    shutil.copyfileobj(source, target)
                path.chmod(0o644)


def package(directory, output):
    if not directory.is_dir() or directory.is_symlink():
        raise ValueError('Expected a regular Vite build directory.')
    output.mkdir(parents=True, exist_ok=True)
    with io.BytesIO() as stream:
        with tarfile.open(fileobj=stream, mode='w:gz') as archive:
            for path in sorted(directory.rglob('*')):
                relative = path.relative_to(directory).as_posix()
                safe_path(relative)
                if path.is_symlink() or not (path.is_dir() or path.is_file()):
                    raise ValueError('Vite build must contain only regular files and directories.')
                if path.is_file():
                    archive.add(path, arcname=relative, recursive=False)
        data = stream.getvalue()
    if len(data) > MAX_ARCHIVE:
        raise ValueError('Frontend archive is too large.')
    with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as archive:
        archive_members(archive)
    value = dict(format=1, repository=os.environ['GITHUB_REPOSITORY'], version=os.environ['RELEASE_TAG'],
                 commit=os.environ['GITHUB_SHA'], archive_sha256=sha256(data), archive_bytes=len(data),
                 content_sha256=content_digest(directory))
    encoded = (json.dumps(value, sort_keys=True) + '\n').encode()
    parse_manifest(encoded, value['version'], value['repository'])
    atomic_write(output / 'frontend.tar.gz', data)
    atomic_write(output / 'frontend.json', encoded)


def verified_archive(data, manifest):
    if len(data) != manifest['archive_bytes'] or sha256(data) != manifest['archive_sha256']:
        raise ValueError('Frontend archive checksum or size differs from the manifest.')
    return data


def fetch_release(repository, tag):
    checked(tag, TAG_PATTERN, 'release tag')
    metadata = github(repository, 'releases/tags/' + quote(tag, safe=''))
    if metadata.get('draft') or metadata.get('tag_name') != tag or not metadata.get('published_at'):
        raise ValueError('Expected a matching published frontend release.')
    assets = {name: [asset for asset in metadata.get('assets', []) if asset['name'] == name] for name in ASSETS}
    if any(len(values) != 1 for values in assets.values()):
        raise ValueError('Release requires exactly one frontend.json and frontend.tar.gz.')
    digests = {name: checked(values[0].get('digest', ''), r'sha256:[a-f0-9]{64}', 'GitHub asset digest')
               for name, values in assets.items()}
    url = f'https://github.com/{repository}/releases/download/{quote(tag, safe="")}/'
    data = request(url + 'frontend.json', 16384)
    if 'sha256:' + sha256(data) != digests['frontend.json']:
        raise ValueError('Frontend manifest differs from GitHub asset metadata.')
    manifest = parse_manifest(data, tag, repository)
    if tag_commit(repository, tag) != manifest['commit']:
        raise ValueError('Frontend tag and manifest identify different commits.')
    require_main(repository, manifest['commit'])
    require_ci(repository, manifest['commit'])
    if digests['frontend.tar.gz'] != 'sha256:' + manifest['archive_sha256']:
        raise ValueError('Frontend archive digest differs from GitHub asset metadata.')
    return manifest, url + 'frontend.tar.gz'


def content_digest(directory):
    digest = hashlib.sha256()
    for path in sorted(directory.rglob('*')):
        if path.is_file():
            name = path.relative_to(directory).as_posix().encode()
            digest.update(len(name).to_bytes(4, 'big'))
            digest.update(name)
            digest.update(hashlib.sha256(path.read_bytes()).digest())
    return digest.hexdigest()


def shared_assets(directory, state):
    source, target = directory / 'assets', state / 'assets'
    if not source.exists():
        return
    target.mkdir(exist_ok=True, mode=0o755)
    paths = [path for path in source.rglob('*') if path.is_file()]
    for path in paths:
        existing = target / path.relative_to(source)
        if existing.exists() and sha256(existing.read_bytes()) != sha256(path.read_bytes()):
            raise ValueError('A previously published asset name has different content.')
    for path in paths:
        existing = target / path.relative_to(source)
        existing.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
        if not existing.exists():
            atomic_write(existing, path.read_bytes())
    shutil.rmtree(source)
    source.symlink_to(target, target_is_directory=True)


def probe(config, directory):
    index = (directory / 'index.html').read_bytes()
    paths = ['index.html', *sorted(set(re.findall(r'(?:src|href)="/(assets/[^"?#]+)', index.decode('utf-8'))))]
    for path in paths:
        safe_path(path)
        expected = (directory / path).read_bytes()
        connection = http.client.HTTPSConnection(config['hostname'], timeout=10)
        try:
            connection.sock = ssl.create_default_context().wrap_socket(
                socket.create_connection(('127.0.0.1', 443), timeout=10), server_hostname=config['hostname'])
            connection.request('GET', '/' + quote(path, safe='/') + '?deployment=' + uuid.uuid4().hex,
                               headers={'Accept-Encoding': 'identity', 'Cache-Control': 'no-cache'})
            response = connection.getresponse()
            actual = response.read(MAX_EXPANDED + 1)
            if response.status != 200 or actual != expected:
                raise RuntimeError('Caddy did not serve the expected frontend files.')
        finally:
            connection.close()


class Deployment:
    def __init__(self, config, probe_files=probe):
        self.config = config
        self.state = Path(config['state'])
        self.probe_files = probe_files

    def bundle(self, link):
        target = os.readlink(self.state / link)
        checked(target, r'releases/[a-f0-9]{32}/dist', 'stored frontend release path')
        directory = self.state / target
        if directory.is_symlink() or directory.parent.is_symlink() or not (directory / 'index.html').is_file():
            raise ValueError('Stored frontend release directory is invalid.')
        return directory

    def record(self, directory):
        return json.loads((directory.parent / 'record.json').read_text())

    def run(self, operation, tag=''):
        remote_command(operation, tag)
        with deployment_lock(self.state):
            current = self.bundle('current')
            record = self.record(current)
            pending = self.state / 'pending.json'
            if operation == 'status':
                try:
                    self.probe_files(self.config, current)
                    healthy = True
                except Exception:
                    healthy = False
                print(json.dumps(dict(version=record['version'], pending=pending.exists(), healthy=healthy)))
                return
            if pending.exists():
                raise RuntimeError('An incomplete frontend deployment requires local operator review.')
            if Path(self.config['web_root']).resolve() != current:
                raise RuntimeError('The Caddy web root no longer points to the managed frontend.')
            if operation == 'deploy' and tag == record['version']:
                raise RuntimeError('This frontend release is already active; rollback history was preserved.')
            if operation == 'rollback':
                candidate = self.bundle('previous')
                target = self.record(candidate)
            else:
                target, archive_url = fetch_release(self.config['repository'], tag)
                if operation == 'plan':
                    print(json.dumps(dict(version=tag, current=record['version'],
                                          content_changed=target['content_sha256'] != record['content_sha256'])))
                    return
                if shutil.disk_usage(self.state).free < MAX_EXPANDED * 2:
                    raise RuntimeError('Insufficient free disk space for the frontend bundle.')
                data = verified_archive(request(archive_url, MAX_ARCHIVE), target)
                bundle = self.state / 'releases' / uuid.uuid4().hex
                bundle.mkdir(mode=0o755)
                candidate = bundle / 'dist'
                candidate.mkdir(mode=0o755)
                try:
                    unpack(data, candidate)
                    if content_digest(candidate) != target['content_sha256']:
                        raise ValueError('Extracted frontend content differs from its manifest.')
                    shared_assets(candidate, self.state)
                    write_json(bundle / 'record.json', target)
                except Exception:
                    shutil.rmtree(bundle)
                    raise
            old_current = os.readlink(self.state / 'current')
            old_previous = os.readlink(self.state / 'previous') if (self.state / 'previous').is_symlink() else None
            write_json(pending, dict(current=old_current, previous=old_previous,
                                     candidate=str(candidate.relative_to(self.state))))
            try:
                atomic_link(self.state / 'current', str(candidate.relative_to(self.state)))
                self.probe_files(self.config, candidate)
                atomic_link(self.state / 'previous', old_current)
            except Exception as error:
                try:
                    atomic_link(self.state / 'current', old_current)
                    if old_previous:
                        atomic_link(self.state / 'previous', old_previous)
                    else:
                        (self.state / 'previous').unlink(missing_ok=True)
                    self.probe_files(self.config, current)
                    pending.unlink()
                except Exception:
                    print('Frontend recovery could not be verified; pending state retained.', flush=True)
                raise RuntimeError('Frontend deployment failed; the previous frontend was restored if its check passed.') from error
            pending.unlink()
            print(f'Frontend {target["version"]} is active; backend services were not changed.')


def remote_command(operation, tag=''):
    if operation not in {'plan', 'deploy', 'rollback', 'status'}:
        raise ValueError('Unsupported frontend operation.')
    if operation in {'plan', 'deploy'}:
        checked(tag, TAG_PATTERN, 'release tag')
        return f'{operation} {tag}'
    if tag:
        raise ValueError('Rollback and status do not accept a release tag.')
    return operation


def ssh_client(operation, tag, environment):
    command = remote_command(operation, tag)
    host = checked(environment['DEPLOY_HOST'], r'[A-Za-z0-9][A-Za-z0-9.-]*', 'deployment host')
    user = checked(environment['DEPLOY_USER'], r'[a-z_][a-z0-9_-]*', 'deployment user')
    port = int(environment.get('DEPLOY_PORT') or '22')
    if not 1 <= port <= 65535:
        raise ValueError('Invalid SSH port.')
    host_key = checked(environment['DEPLOY_HOST_KEY'].strip(), r'ssh-ed25519 [A-Za-z0-9+/]+={0,2}', 'SSH host key')
    private_key = environment['DEPLOY_SSH_KEY'].replace('\r\n', '\n')
    if not private_key.startswith('-----BEGIN OPENSSH PRIVATE KEY-----\n'):
        raise ValueError('Expected a dedicated OpenSSH private key.')
    with tempfile.TemporaryDirectory(prefix='frontend-ssh-') as name:
        directory = Path(name)
        key, known_hosts = directory / 'identity', directory / 'known_hosts'
        atomic_write(key, (private_key.rstrip() + '\n').encode(), 0o600)
        atomic_write(known_hosts, ('frontend-production ' + host_key + '\n').encode(), 0o600)
        subprocess.run(['ssh', '-F', '/dev/null', '-T', '-p', str(port), '-i', str(key),
                        '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes',
                        '-o', 'HostKeyAlias=frontend-production', '-o', f'UserKnownHostsFile={known_hosts}',
                        '-o', 'GlobalKnownHostsFile=/dev/null', '-o', 'ClearAllForwardings=yes',
                        '-o', 'ConnectTimeout=15', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3',
                        f'{user}@{host}', command], stdin=subprocess.DEVNULL, check=True, timeout=900)


def dispatch_ssh():
    supplied = shlex.split(os.environ.get('SSH_ORIGINAL_COMMAND', ''))
    if not 1 <= len(supplied) <= 2:
        raise ValueError('Expected plan/deploy TAG, rollback or status.')
    command = remote_command(supplied[0], supplied[1] if len(supplied) == 2 else '')
    environment = {'PATH': '/usr/bin:/bin', 'HOME': pwd.getpwnam(ACCOUNT).pw_dir,
                   'XDG_RUNTIME_DIR': f'/run/user/{os.geteuid()}',
                   'DBUS_SESSION_BUS_ADDRESS': f'unix:path=/run/user/{os.geteuid()}/bus'}
    unit = 'frontend-deploy-' + uuid.uuid4().hex
    result = subprocess.run(['/usr/bin/systemd-run', '--user', '--quiet', '--wait', '--collect', '--unit', unit,
                             '--property=UMask=0022', '--property=RuntimeMaxSec=600',
                             '--property=NoNewPrivileges=yes', '/usr/bin/python3', '-I',
                             str(INSTALL / 'frontend.py'), 'worker', *command.split()],
                            env=environment, stdin=subprocess.DEVNULL, check=False)
    subprocess.run(['/usr/bin/journalctl', '--user', '--unit', unit, '--no-pager', '--output', 'cat', '--lines', '50'],
                   env=environment, stdin=subprocess.DEVNULL, check=False)
    if result.returncode:
        raise RuntimeError('The frontend worker failed; check status and the local deployment journal.')


def exchange_paths(first, second):
    libc = ctypes.CDLL(None, use_errno=True)
    exchange = libc.renameat2
    exchange.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    exchange.restype = ctypes.c_int
    if exchange(-100, os.fsencode(first), -100, os.fsencode(second), 2):
        raise OSError(ctypes.get_errno(), 'Atomic frontend directory exchange failed.')


def require_root():
    if os.geteuid() != 0:
        raise RuntimeError('Installation and recovery require local root access.')


def install(args):
    require_root()
    os.umask(0o022)
    checked(args.repository, REPOSITORY_PATTERN, 'repository')
    checked(args.hostname, r'[A-Za-z0-9][A-Za-z0-9.-]*', 'frontend hostname')
    public_key = ' '.join(args.public_key.read_text().split()[:2])
    checked(public_key, r'ssh-ed25519 [A-Za-z0-9+/]+={0,2}', 'dedicated frontend deployment public key')
    web_root = args.web_root.absolute()
    state = STATE
    if CONFIG.exists() or state.exists() or INSTALL.exists():
        raise RuntimeError('Frontend deployment already exists or needs review after an incomplete installation.')
    try:
        pwd.getpwnam(ACCOUNT)
    except KeyError:
        pass
    else:
        raise RuntimeError('The frontend deployment account already exists; review it before installing.')
    if web_root.is_symlink() or not (web_root / 'index.html').is_file():
        raise ValueError('Expected the current regular Caddy frontend directory containing index.html.')
    paths = list(web_root.rglob('*'))
    if any(path.is_symlink() or not (path.is_file() or path.is_dir()) for path in paths):
        raise ValueError('The existing frontend contains links or special files; review it before installing.')
    if len(paths) > 10000 or sum(path.stat().st_size for path in paths if path.is_file()) > MAX_EXPANDED:
        raise ValueError('The existing frontend exceeds the bundle limits.')
    config = dict(repository=args.repository, hostname=args.hostname, web_root=str(web_root), state=str(state))
    probe(config, web_root)
    subprocess.run(['/usr/sbin/useradd', '--user-group', '--home-dir', '/var/lib/krktransit-frontend-ssh',
                    '--shell', '/bin/sh', '--no-create-home', ACCOUNT], check=True)
    subprocess.run(['/usr/bin/passwd', '--lock', ACCOUNT], capture_output=True, check=True)
    account = pwd.getpwnam(ACCOUNT)
    for path in (INSTALL, CONFIG.parent, state, state / 'releases', Path(account.pw_dir), Path(account.pw_dir) / '.ssh'):
        path.mkdir(mode=0o755, parents=True, exist_ok=True)
        path.chmod(0o755)
        os.chown(path, 0, 0)
    atomic_write(INSTALL / 'frontend.py', Path(__file__).read_bytes())
    write_json(CONFIG, config)
    bundle = state / 'releases' / uuid.uuid4().hex
    bundle.mkdir(mode=0o755)
    directory = bundle / 'dist'
    shutil.copytree(web_root, directory)
    for path in [directory, *directory.rglob('*')]:
        path.chmod(0o755 if path.is_dir() else 0o644)
    record = dict(version='bootstrap-' + uuid.uuid4().hex, content_sha256=content_digest(directory))
    shared_assets(directory, state)
    write_json(bundle / 'record.json', record)
    atomic_link(state / 'current', str(directory.relative_to(state)))
    probe(config, directory)
    subprocess.run(['/usr/bin/loginctl', 'enable-linger', ACCOUNT], check=True)
    for path in [state, *state.rglob('*')]:
        os.chown(path, account.pw_uid, account.pw_gid, follow_symlinks=False)
    original = web_root.parent / ('.frontend-before-cd-' + uuid.uuid4().hex)
    original.symlink_to(state / 'current', target_is_directory=True)
    exchange_paths(web_root, original)
    try:
        probe(config, directory)
    except Exception:
        exchange_paths(web_root, original)
        original.unlink()
        raise RuntimeError('The original frontend was restored after the installation check failed.')
    forced = '/usr/bin/python3 -I /opt/krktransit-frontend/frontend.py ssh'
    atomic_write(Path(account.pw_dir) / '.ssh' / 'authorized_keys',
                 (f'restrict,command="{forced}" {public_key}\n').encode())
    print('Restricted frontend deployment installed. Existing frontend content was preserved.')
    print('Original static directory retained at: ' + str(original))
    print('No Caddy reload, backend restart, Docker access or runtime sudo was required.')


def recover(config):
    require_root()
    account = pwd.getpwnam(ACCOUNT)
    os.setgroups([])
    os.setgid(account.pw_gid)
    os.setuid(account.pw_uid)
    deployment = Deployment(config)
    with deployment_lock(deployment.state):
        pending = deployment.state / 'pending.json'
        value = json.loads(pending.read_text())
        for key in ('current', 'previous', 'candidate'):
            if value[key] is not None:
                checked(value[key], r'releases/[a-f0-9]{32}/dist', 'stored frontend release path')
        atomic_link(deployment.state / 'current', value['current'])
        if value['previous']:
            atomic_link(deployment.state / 'previous', value['previous'])
        else:
            (deployment.state / 'previous').unlink(missing_ok=True)
        deployment.probe_files(config, deployment.bundle('current'))
        pending.unlink()
        print('The frontend active before the interrupted operation was restored and checked.')


def main():
    parser = argparse.ArgumentParser(description='Publish and deploy static frontend releases independently of the backend.')
    modes = parser.add_subparsers(dest='mode', required=True)
    validation = modes.add_parser('guard')
    validation.add_argument('--timeout', type=int, default=1200)
    packaging = modes.add_parser('package')
    packaging.add_argument('--directory', type=Path, default=Path('dist'))
    packaging.add_argument('--output', type=Path, required=True)
    verification = modes.add_parser('verify')
    verification.add_argument('--directory', type=Path, required=True)
    for name in ('client', 'worker'):
        operation = modes.add_parser(name)
        operation.add_argument('operation', choices=('plan', 'deploy', 'rollback', 'status'))
        operation.add_argument('tag', nargs='?', default='')
    modes.add_parser('ssh')
    modes.add_parser('recover')
    setup = modes.add_parser('install')
    setup.add_argument('--web-root', type=Path, required=True)
    setup.add_argument('--repository', required=True)
    setup.add_argument('--hostname', required=True)
    setup.add_argument('--public-key', type=Path, required=True)
    args = parser.parse_args()
    if args.mode == 'guard':
        guard(args.timeout)
    elif args.mode == 'package':
        package(args.directory, args.output)
    elif args.mode == 'verify':
        value = parse_manifest((args.directory / 'frontend.json').read_bytes(), os.environ['RELEASE_TAG'],
                               os.environ['GITHUB_REPOSITORY'])
        if value['commit'] != os.environ['GITHUB_SHA']:
            raise ValueError('Bundle commit differs from the release event.')
        data = verified_archive((args.directory / 'frontend.tar.gz').read_bytes(), value)
        with tempfile.TemporaryDirectory(prefix='frontend-verify-') as name:
            unpack(data, Path(name))
            if content_digest(Path(name)) != value['content_sha256']:
                raise ValueError('Bundle content differs from its manifest.')
    elif args.mode == 'client':
        ssh_client(args.operation, args.tag, os.environ)
    elif args.mode == 'install':
        install(args)
    else:
        config = json.loads(CONFIG.read_text())
        if args.mode == 'recover':
            recover(config)
        else:
            if os.geteuid() != pwd.getpwnam(ACCOUNT).pw_uid:
                raise RuntimeError('Frontend operations must run as the restricted frontend account.')
            os.umask(0o022)
            if args.mode == 'ssh':
                dispatch_ssh()
            else:
                Deployment(config).run(args.operation, args.tag)


if __name__ == '__main__':
    try:
        main()
    except (ValueError, RuntimeError) as error:
        print('Frontend command failed: ' + str(error), file=sys.stderr)
        sys.exit(1)
    except Exception as error:
        print('Frontend command failed (' + type(error).__name__ + '); inspect the local journal. '
              'Credentials and raw subprocess output are withheld.',
              file=sys.stderr)
        sys.exit(1)
