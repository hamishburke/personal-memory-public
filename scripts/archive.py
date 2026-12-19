"""Encrypt an isolated copy of immutable personal-memory objects. No cloud access."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tarfile
import tempfile

GPG = ['gpg', '--no-options', '--batch', '--no-auto-key-retrieve', '--auto-key-locate', 'local']
PREFIXES = ('raw/', 'facts/log/')
MANIFEST = 'sha256.json'


def check(condition):
    if not condition:
        raise ValueError('Invalid or incomplete snapshot')


def valid(name):
    check(name.startswith(PREFIXES) and '\\' not in name and '\0' not in name)
    check(all(part not in ('', '.', '..') for part in name.split('/')))


def inventory(root):
    result = {}
    def walk(folder):
        for path in sorted(folder.iterdir()):
            info = path.lstat()
            if stat.S_ISDIR(info.st_mode):
                walk(path)
            else:
                check(stat.S_ISREG(info.st_mode) and info.st_nlink == 1)
                name = path.relative_to(root).as_posix()
                valid(name)
                result[name] = (info.st_size, info.st_mtime_ns, info.st_ino)
    check(not root.is_symlink() and not (root/'facts').is_symlink())
    for prefix in PREFIXES:
        folder = root/prefix
        check(stat.S_ISDIR(folder.lstat().st_mode))
        walk(folder)
        check(any(name.startswith(prefix) for name in result))
    return result


class HashReader:
    def __init__(self, stream):
        self.stream = stream
        self.digest = hashlib.sha256()

    def read(self, size=-1):
        data = self.stream.read(size)
        self.digest.update(data)
        return data


def save(root, dest, recipient):
    check(re.fullmatch('[A-Fa-f0-9]{40}|[A-Fa-f0-9]{64}', recipient))
    check(not os.path.lexists(dest) and root.resolve() not in dest.resolve().parents)
    before = inventory(root)
    hashes = {}
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        encrypted = Path(tmp)/'encrypted'
        args = GPG + ['--trust-model', 'always', '--recipient', recipient, '--encrypt']
        with encrypted.open('xb') as output, subprocess.Popen(args, stdin=subprocess.PIPE, stdout=output) as proc:
            assert proc.stdin is not None
            with proc.stdin, tarfile.open(mode='w|', fileobj=proc.stdin) as tar:
                for key, (size, _, _) in before.items():
                    entry = tarfile.TarInfo(key)
                    entry.size = size
                    with os.fdopen(os.open(root/key, os.O_RDONLY | os.O_NOFOLLOW), 'rb') as source:
                        reader = HashReader(source)
                        tar.addfile(entry, reader)
                        hashes[key] = reader.digest.hexdigest()
                data = json.dumps(hashes, sort_keys=True).encode()
                entry = tarfile.TarInfo(MANIFEST)
                entry.size = len(data)
                tar.addfile(entry, io.BytesIO(data))
            check(proc.wait() == 0)
            os.fsync(output.fileno())
        check(before == inventory(root))
        os.link(encrypted, dest)
    return len(hashes)


def restore(archive, dest):
    check(not os.path.lexists(dest) and stat.S_ISREG(archive.lstat().st_mode))
    hashes = {}
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        staging = Path(tmp)/'store'
        staging.mkdir()
        with tempfile.TemporaryFile(dir=tmp) as plain, archive.open('rb') as source:
            subprocess.run(GPG + ['--decrypt'], stdin=source, stdout=plain, check=True)
            plain.seek(0)
            manifest = None
            with tarfile.open(mode='r:', fileobj=plain) as tar:
                for member in tar:
                    check(member.isfile() and not member.issparse() and manifest is None)
                    key = member.name
                    content = tar.extractfile(member)
                    assert content is not None
                    with content as stream:
                        if key == MANIFEST:
                            check(member.size <= 128 * 1024 * 1024)
                            manifest = json.load(stream)
                            continue
                        valid(key)
                        path = staging/key
                        path.parent.mkdir(parents=True, exist_ok=True)
                        reader = HashReader(stream)
                        with path.open('xb') as output:
                            shutil.copyfileobj(reader, output)
                        hashes[key] = reader.digest.hexdigest()
        check(hashes == manifest and len(inventory(staging)) == len(hashes))
        dest.mkdir(mode=0o700)
        try:
            staging.rename(dest)
        except BaseException:
            dest.rmdir()
            raise
    return len(hashes)


if __name__ == '__main__':
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=('save','restore'))
    parser.add_argument('source', type=Path)
    parser.add_argument('destination', type=Path)
    parser.add_argument('recipient', nargs='?', help='Verified full public key fingerprint (save only)')
    args = parser.parse_args()
    if bool(args.recipient) != (args.command == 'save'):
        parser.error('A recipient is required for save only')
    try:
        count = save(args.source, args.destination, args.recipient) if args.command == 'save' else restore(args.source, args.destination)
    except (OSError, ValueError, subprocess.SubprocessError, tarfile.TarError):
        parser.exit(1, 'Archive operation failed. Check the key, input, free space and destination.\n')
    print(f'{count} immutable objects')
