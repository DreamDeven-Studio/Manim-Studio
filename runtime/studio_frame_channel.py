"""Dedicated, authenticated local frame stream for Windows render workers."""
import os

_stream = None

def connect(key):
    global _stream
    if os.name != 'nt' or not os.getenv('STUDIO_FRAME_PORT'):
        return
    import socket
    port = int(os.environ.pop('STUDIO_FRAME_PORT'))
    token = os.environ.pop('STUDIO_FRAME_TOKEN')
    _stream = socket.create_connection(('127.0.0.1', port), timeout=5)
    _stream.sendall(token.encode('ascii'))
    _stream.settimeout(None)
    os.environ[key] = '-1'

def write(fd, data):
    return _stream.send(data) if fd == -1 else os.write(fd, data)

def close(fd):
    if fd == -1:
        _stream.close()
    else:
        os.close(fd)
