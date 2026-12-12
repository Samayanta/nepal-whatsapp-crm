// Registers the '@/' + '.ts' resolution hooks for the worker's
// strip-types run. Import from the entry command:
//   node --import ./worker/register-alias.mjs worker/src/index.ts
import { register } from 'node:module'

register(new URL('./alias-loader.mjs', import.meta.url))
