"""Manage optional local preview overrides, independently of Chrome settings."""
import argparse
import json
import os
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'native'))
from host import COMPILERS, windows_preference_path, windows_preferences
from platform_utils import private_directory
from project_context import _atomic_bytes


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--project', type=str.lower, help='24 hexadecimal characters. Omit for defaults.')
    parser.add_argument('--completion', choices=('on', 'off', 'inherit'))
    parser.add_argument('--preview', choices=('on', 'off', 'inherit'))
    parser.add_argument('--engine', dest='previewEngine', choices=('mathjax', 'tex', 'inherit'))
    parser.add_argument('--compiler', dest='texCompiler', choices=COMPILERS + ('inherit',))
    parser.add_argument('--clear', action='store_true', help='Reset just this scope to browser settings.')
    args = vars(parser.parse_args())
    if os.name != 'nt':
        parser.error('This command is for Windows. On macOS use Personal Tools.')
    project = args.pop('project')
    clear = args.pop('clear')
    changes = {key: value for key, value in args.items() if value is not None}
    if clear and changes:
        parser.error('--clear cannot be combined with other changes.')
    home = Path.home()
    try:
        path = windows_preference_path(home, project)
        values = {} if clear else windows_preferences(home, project)
        for key, value in changes.items():
            if value == 'inherit':
                values.pop(key, None)
            else:
                values[key] = {'on': True, 'off': False}.get(value, value)
        if clear or changes:
            private_directory(path.parent.parent)
            private_directory(path.parent)
            _atomic_bytes(path, json.dumps(values).encode('utf-8'), replace=True)
        print(json.dumps(values))
    except (OSError, ValueError) as error:
        parser.error(str(error))


if __name__ == '__main__':
    main()
