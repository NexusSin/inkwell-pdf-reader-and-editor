// The license page of the installers (the Windows installer's and the Linux setup's): the MIT License of LICENSE, then a
// note that the third-party software Inkwell PDF includes has its own licenses, in THIRD_PARTY_NOTICES.md and licenses/,
// which are installed next to the program. Written to build/license.txt before electron-builder runs (package.json).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const license = readFileSync(join(root, 'LICENSE'), 'utf8').trimEnd();
const note = `Third-party software

Inkwell PDF includes third-party software and fonts, each under its own license (MIT, Apache 2.0, BSD, ISC, the SIL
Open Font License, the Mozilla Public License 2.0 and others). They are listed in THIRD_PARTY_NOTICES.md, which is
installed next to the program together with their license texts in the "licenses" folder, and shown in the app under
About Inkwell PDF, Open-source licences.`;
writeFileSync(join(root, 'build', 'license.txt'), `${license}\n\n\n${note}\n`);
