"""Add one named profile, preserving the original file byte for byte around it."""
import os
import re
import tempfile
from pathlib import Path

from configobj import ConfigObj


NAME = 'OpenCode Wallpaper'
CONFIG = Path(os.environ.get('XDG_CONFIG_HOME') or Path.home() / '.config') / 'terminator/config'


def parse(data):
    return ConfigObj(data.decode('utf-8').splitlines(), interpolation=False, raise_errors=True)


def profiles():
    data = parse(CONFIG.read_bytes()) if CONFIG.exists() else {}
    return {'default': {}, **data.get('profiles', {})}


def install():
    if CONFIG.is_symlink():
        raise ValueError('Refusing to replace a symlink')
    CONFIG.parent.mkdir(parents=True, exist_ok=True)
    exists = CONFIG.exists()
    original = CONFIG.read_bytes() if exists else b''
    parsed = parse(original)
    if NAME in parsed.get('profiles', {}):
        raise ValueError('Profile name already in use')
    block = f'''  [[{NAME}]]
    use_theme_colors = False
    background_type = transparent
    background_darkness = 0.0
    background_image_mode = scale_and_crop
'''.encode()
    header = re.search(rb'(?m)^[ \t]*\[profiles\][ \t]*(?:#.*)?\r?\n', original)
    if 'profiles' in parsed and not header:
        raise ValueError('Unrecognized profile section')
    if header:
        updated = original[:header.end()] + block + original[header.end():]
    else:
        updated = original + b'\n[profiles]\n  [[default]]\n' + block
    check = parse(updated)
    del check['profiles'][NAME]
    if 'profiles' not in parsed:
        del check['profiles']
    if check.dict() != parsed.dict():
        raise ValueError('Unexpected config change')

    backup = None
    with tempfile.NamedTemporaryFile(dir=CONFIG.parent, delete=False) as temp:
        temp.write(updated)
    try:
        if exists:
            with tempfile.NamedTemporaryFile(prefix='config.wallpaper.bak.', dir=CONFIG.parent, delete=False) as copy:
                copy.write(original)
                backup = copy.name
            if CONFIG.is_symlink() or CONFIG.read_bytes() != original:
                raise ValueError('Concurrent modification')
            os.replace(temp.name, CONFIG)
        else:
            os.link(temp.name, CONFIG)
    finally:
        Path(temp.name).unlink(missing_ok=True)
    return backup
