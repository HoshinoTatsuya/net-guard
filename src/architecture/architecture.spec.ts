import { resolve } from 'node:path';

import type { ArchConfig } from '@hoshinotatsuya/arch-gates';
import { rules } from '@hoshinotatsuya/arch-gates/rules';

/**
 * The gates that the family's packages check in consumers, applied to the package itself.
 * The "one file, one declaration" allowances are a ratchet: `ARCH_UPDATE=1` only
 * lowers them to the actual state; a new offender is added by editing the file by hand.
 */
const ARCH: ArchConfig = { root: resolve(__dirname, '..', '..') };

rules.oneDeclarationPerFile(ARCH, {
  allowlist: 'src/architecture/one-declaration-per-file.allowlist.json',
  minSample: 23,
});

rules.specsDoNotTimeWithWallClock(ARCH, {
  allowlist: 'src/architecture/wall-clock-in-specs.allowlist.json',
  minSample: 8,
});

rules.noEmptyDirectories(ARCH, { minVisited: 2 });

rules.typeCheckNotSuppressed(ARCH, { tsconfigs: { 'tsconfig.json': 31 } });

rules.noForbiddenScripts(ARCH, { scripts: ['Cyrillic'], allowFiles: ['README.ru.md'], minFiles: 120 });
