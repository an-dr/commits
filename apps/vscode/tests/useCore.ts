import * as fs from "node:fs";
import * as path from "node:path";

import { setCoreFile } from "@/core/core";

// `npm test` builds this file; run `npm run core` before calling vitest alone.
setCoreFile(() => fs.readFileSync(path.resolve(__dirname, "../../../dist/core/commits_core.wasm")));
