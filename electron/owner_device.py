"""A shared owner-device key, protected by the OS credential vault."""
import hashlib
import json
import time
import uuid
import sys
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PrivateFormat, PublicFormat, NoEncryption


def vault():
    import keyring
    backend = keyring.get_keyring()
    expected = 'keyring.backends.Windows' if sys.platform == 'win32' else 'keyring.backends.macOS'
    if not type(backend).__module__.startswith(expected):
        raise RuntimeError('必须使用系统安全凭据存储，不能明文保存管理员设备密钥')
    return backend


def private_key(create=False):
    backend = vault()
    raw = backend.get_password('studio.astereve.owner-device', 'owner')
    if not raw and create:
        key = Ed25519PrivateKey.generate()
        raw = key.private_bytes(Encoding.Raw, PrivateFormat.Raw, NoEncryption()).hex()
        backend.set_password('studio.astereve.owner-device', 'owner', raw)
    return Ed25519PrivateKey.from_private_bytes(bytes.fromhex(raw)) if raw else None


def public_key():
    return private_key(True).public_key().public_bytes(Encoding.Raw, PublicFormat.Raw).hex()


def signature_headers(method, path, body):
    try:
        key = private_key()
    except Exception:
        return {}  # Server still fails closed for privileged accounts.
    if key is None:
        return {}
    digest = hashlib.sha256(body or b'').hexdigest()
    timestamp, nonce = str(int(time.time())), uuid.uuid4().hex
    message = '\n'.join((method, path, digest, timestamp, nonce)).encode()
    return {'X-Device-Time': timestamp, 'X-Device-Nonce': nonce, 'X-Device-Body': digest,
            'X-Device-Signature': key.sign(message).hex()}
