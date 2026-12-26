// A part the conformance kit plants (isolation.parts, docs/runtime-spec.md §9.2): the command of a planted hook. It says
// that it ran by writing the file its argument names; a session that keeps hooks out never runs it.
//   node ran.mjs <file>
import fs from 'node:fs';

fs.writeFileSync(process.argv[2], `${new Date().toISOString()} ran\n`);
