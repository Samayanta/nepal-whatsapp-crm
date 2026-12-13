// Resolution hooks that let the worker run straight from TypeScript
// sources with `node --experimental-strip-types` (DECISIONS D-018:
// the worker is a second entrypoint of the SAME package — one source
// tree, one alias vocabulary, no build step).
//
// What it does, and nothing more:
//   '@/…'          → <repo>/src/…
//   '@app-messages'→ <repo>/messages/en.json (format: 'json', which
//                    supplies the import attribute Node would
//                    otherwise require for JSON modules)
//   './x' / '../x' → retried with a '.ts' extension when the bare
//                    specifier misses (src files import each other
//                    extensionless, bundler-style; strip-types needs
//                    the explicit extension)
// Package specifiers (bare '…' like 'node:…' or '@supabase/…') pass
// straight through to Node's default resolution.

import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);
const SRC_DIR = path.join(REPO_ROOT, 'src');
const MESSAGES_JSON = path.join(REPO_ROOT, 'messages', 'en.json');

function isRelative(specifier) {
  return specifier.startsWith('./') || specifier.startsWith('../');
}

export async function resolve(specifier, context, next) {
  // '@/x/y' → src/x/y
  if (specifier.startsWith('@/')) {
    const mapped = pathToFileURL(path.join(SRC_DIR, specifier.slice(2)));
    try {
      return await next(mapped.href, context);
    } catch (err) {
      if (err?.code === 'ERR_MODULE_NOT_FOUND' && !specifier.endsWith('.ts')) {
        return await next(mapped.href + '.ts', context);
      }
      // '@/lib/messaging' → directory: Node ESM has no index
      // resolution; retry with the explicit /index.ts.
      if (err?.code === 'ERR_UNSUPPORTED_DIR_IMPORT') {
        return await next(mapped.href + '/index.ts', context);
      }
      throw err;
    }
  }

  // '@app-messages' → messages/en.json as a JSON module. Returning
  // the format from the resolve hook is the documented way to load
  // JSON without an import attribute on the (bundler-written) import.
  if (specifier === '@app-messages') {
    return {
      url: pathToFileURL(MESSAGES_JSON).href,
      format: 'json',
      shortCircuit: true,
    };
  }

  // Extensionless relative TS imports (bundler style) — retry with
  // '.ts' when the bare form misses.
  if (isRelative(specifier) && !/\.(ts|tsx|js|mjs|cjs|json)$/.test(specifier)) {
    try {
      return await next(specifier, context);
    } catch (err) {
      if (err?.code === 'ERR_MODULE_NOT_FOUND') {
        return await next(specifier + '.ts', context);
      }
      if (err?.code === 'ERR_UNSUPPORTED_DIR_IMPORT') {
        return await next(specifier + '/index.ts', context);
      }
      throw err;
    }
  }

  return next(specifier, context);
}
