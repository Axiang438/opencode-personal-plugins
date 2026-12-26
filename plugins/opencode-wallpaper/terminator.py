"""Keep one pane's wallpaper alive only while its TUI owns the pipe."""
import json
import os
import sys
import tempfile
from pathlib import Path

import dbus
import gi

gi.require_version('GdkPixbuf', '2.0')
from gi.repository import GdkPixbuf


sys.path.insert(0, str(Path(__file__).resolve().parent))
from wallpaper_profile import NAME, install, profiles


def managed(name, profile):
    return (name == NAME and profile.get('background_type') == 'transparent'
            and float(profile.get('background_darkness', '1')) == 0)


def image(filename):
    path = Path(filename).expanduser()
    if not path.is_absolute() or not path.is_file() or path.suffix.lower() not in ('.png', '.jpg', '.jpeg'):
        raise ValueError('Invalid image')
    return path, GdkPixbuf.Pixbuf.new_from_file(str(path))


def run():
    if sys.argv[1:2] == ['validate']:
        image(sys.argv[2])
        return
    configs = profiles()
    if len(sys.argv) == 1:
        print(json.dumps([{
            'name': name,
            'image': profile.get('background_type') == 'image' or managed(name, profile),
            'managed': managed(name, profile),
            'darkness': profile.get('background_darkness', '默认'),
        } for name, profile in configs.items()]))
        return

    action, wallpaper, restore, filename, darkness, pending = sys.argv[1:]
    if wallpaper == restore or restore not in configs:
        raise ValueError('Invalid restore profile')
    path, pixbuf = image(filename)

    uuid = os.environ['TERMINATOR_UUID']
    bus = dbus.SessionBus()
    owner = bus.get_name_owner(os.environ['TERMINATOR_DBUS_NAME'])
    instance = str(bus.get_object('org.freedesktop.DBus', '/org/freedesktop/DBus').GetId()) + owner
    pane = bus.get_object(owner, os.environ['TERMINATOR_DBUS_PATH'])
    if uuid not in pane.get_terminals(timeout=2):
        raise ValueError('Pane not found')
    if action == 'install':
        print(json.dumps({'instance': instance, 'backup': install()}))
        return
    auto = managed(wallpaper, configs[wallpaper])
    if auto and pending == instance:
        raise ValueError('Restart Terminator to load the new profile')
    if not auto and configs[wallpaper].get('background_type') != 'image':
        raise ValueError('Invalid wallpaper profile')

    def switch(name):
        pane.switch_profile(uuid, {'profile': name}, timeout=3)

    with tempfile.TemporaryDirectory() as temp:
        if auto:
            if not 0 <= int(darkness) <= 100:
                raise ValueError('Invalid darkness')
            opacity = round(255 * (100 - int(darkness)) / 100)
            shaded = pixbuf.composite_color_simple(pixbuf.get_width(), pixbuf.get_height(),
                                                  GdkPixbuf.InterpType.NEAREST, opacity, 8, 0, 0)
            path = Path(temp) / 'wallpaper.png'
            shaded.savev(str(path), 'png', ['compression'], ['1'])
            del shaded
        del pixbuf
        try:
            switch(wallpaper)
            pane.bg_img(uuid, {'file': str(path)}, timeout=3)
            print('ready', flush=True)
            # The pipe also closes if the parent exits without running plugin cleanup.
            sys.stdin.read(1)
        finally:
            switch(restore)


if __name__ == '__main__':
    run()
