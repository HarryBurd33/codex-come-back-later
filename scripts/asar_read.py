"""Read packaged application source without launching or modifying it."""
import json
import struct
from pathlib import Path


class Asar:
    def __init__(self, path):
        self.path = Path(path)
        with self.path.open('rb') as stream:
            prefix = stream.read(16)
            if len(prefix) != 16:
                raise ValueError('Truncated ASAR header')
            marker, outer, inner, length = struct.unpack('<4I', prefix)
            self.base = 8 + outer
            self.size = stream.seek(0, 2)
            if (marker != 4 or not 0 < length <= 32 * 1024 * 1024 or
                    inner != 4 + length + (-length % 4) or outer != inner + 4 or self.base > self.size):
                raise ValueError('Invalid ASAR header')
            stream.seek(16)
            self.header_bytes = stream.read(length)
            self.header = json.loads(self.header_bytes)
            if not isinstance(self.header, dict) or not isinstance(self.header.get('files'), dict):
                raise ValueError('Missing ASAR directory table')

    def entries(self, node=None, prefix=''):
        for name, value in (node or self.header).get('files', {}).items():
            path = prefix + '/' + name
            if 'files' in value:
                yield from self.entries(value, path)
            else:
                yield path, value

    def read(self, name, *, max_size=None):
        node = self.header
        for part in name.strip('/').split('/'):
            if not isinstance(node, dict) or not isinstance(node.get('files'), dict):
                raise ValueError('Invalid ASAR directory')
            node = node['files'][part]
        if not isinstance(node, dict):
            raise ValueError('Invalid ASAR entry')
        if node.get('unpacked') or 'link' in node:
            raise ValueError('Only packed regular files are supported')
        size = node.get('size')
        offset = node.get('offset')
        if type(size) is not int or size < 0 or (max_size is not None and size > max_size):
            raise ValueError('Invalid or oversized ASAR entry')
        if not isinstance(offset, str) or not offset.isascii() or not offset.isdigit():
            raise ValueError('Invalid ASAR offset')
        start = self.base + int(offset)
        if start + size > self.size:
            raise ValueError('ASAR entry outside archive')
        with self.path.open('rb') as stream:
            stream.seek(start)
            data = stream.read(size)
        if len(data) != size:
            raise ValueError('Truncated ASAR entry')
        return data
