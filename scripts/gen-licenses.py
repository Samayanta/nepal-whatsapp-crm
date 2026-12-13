#!/usr/bin/env python3
"""Generate LICENSES.md from the installed production dependencies.

Walks the top-level node_modules of a repo, reads each package's
declared license(s), and emits a grouped notice file. Run:

    python3 /home/z/my-project/scripts/gen-licenses.py /home/z/my-project/nepal-whatsapp-crm
"""

import json
import sys
from collections import defaultdict
from pathlib import Path

repo = Path(sys.argv[1])
pkg = json.loads((repo / 'package.json').read_text())
prod = {name for name in pkg.get('dependencies', {})}

groups = defaultdict(list)
for name in sorted(prod):
    p = repo / 'node_modules' / name / 'package.json'
    if not p.exists():
        groups['(not installed)'].append(name)
        continue
    meta = json.loads(p.read_text())
    lic = meta.get('license') or ', '.join(meta.get('licenses', [])) or 'UNKNOWN'
    groups[str(lic)].append(f"{name}@{meta.get('version', '?')}")

lines = [
    '# Third-party licenses',
    '',
    'Every runtime dependency of this project, grouped by its declared',
    'license (generated from the installed packages — regenerate with',
    '`scripts/gen-licenses.py`). Each package remains under its own',
    "license; this file is a notice index, not a replacement for the",
    "packages' LICENSE files.",
    '',
    '## This project',
    '',
    'MIT — the fork\'s code. Derived from **wacrm** by Arnas (Pealkmo),',
    'also MIT; the upstream copyright and license are preserved in',
    'LICENSE.',
    '',
    '## The WhatsApp engine',
    '',
    '**@whiskeysockets/baileys** — MIT. Ships with libsignal-protocol',
    'derivations (its own MIT terms apply; see the package). The',
    'unofficial WhatsApp Web protocol integration it provides is the',
    'reason for this fork\'s README disclosure.',
    '',
]

for lic in sorted(groups):
    lines += [f'## {lic}', '']
    lines += [f'- {name}' for name in groups[lic]]
    lines.append('')

(repo / 'LICENSES.md').write_text('\n'.join(lines))
print(f'LICENSES.md written: {sum(len(v) for v in groups.values())} packages')
for lic in sorted(groups):
    print(f'  {lic}: {len(groups[lic])}')
