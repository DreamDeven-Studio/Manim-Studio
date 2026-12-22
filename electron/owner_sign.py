"""Sign account requests with the shared OS-vault owner key; never print keys."""
import base64
import json
import sys
from pathlib import Path

# Embedded Python ignores the script directory in its isolated ._pth mode.
# Include the bundled helper and its private dependencies explicitly.
helper_root = Path(__file__).resolve().parent
sys.path.insert(0, str(helper_root))
sys.path.insert(0, str(helper_root / 'packages'))
if helper_root.name == 'electron':
    sys.path.insert(0, str(helper_root.parent / '.runtime' / 'account-packages'))
from owner_device import public_key, signature_headers

if __name__ == '__main__':
    try:
        request = json.loads(sys.stdin.read(1048576))
        if request.get('action') == 'public':
            result = {'public_key': public_key()}
        else:
            result = signature_headers(request['method'], request['path'], base64.b64decode(request.get('body', ''), validate=True))
        print(json.dumps(result))
    except Exception:
        print('{}')
