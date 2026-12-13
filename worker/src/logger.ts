// Structured logging for the worker.
//
// One JSON line per event to stdout, plus a bounded in-memory ring
// buffer of the most recent events exposed on /status?diagnostics=1
// (admin surface). Baileys wants an ILogger — this implements it over
// the same sink so protocol logs and worker logs interleave in one
// format. QR content is NEVER logged (D-005/D-006).

import type { ILogger } from '@whiskeysockets/baileys/lib/Utils/logger.js';

export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  ts: string;
  level: LogLevel;
  event: string;
  [key: string]: unknown;
}

const LEVEL_ORDER: Record<LogLevel, number> = {
  trace: 10,
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
};

const RING_CAPACITY = 200;

const ring: LogEntry[] = [];

/** Sensitive fields that must never reach a log line. */
const REDACTED_KEYS = new Set([
  'qr',
  'qrContent',
  'creds',
  'accessToken',
  'access_token',
  'password',
  'secret',
  'token',
  'data_encrypted',
  'image',
  'video',
  'audio',
  'document',
]);

function redact(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (REDACTED_KEYS.has(key)) {
      out[key] = '[redacted]';
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = redact(value as Record<string, unknown>);
    } else {
      out[key] = value;
    }
  }
  return out;
}

let minLevel: LogLevel = 'info';

export function setLogLevel(level: LogLevel): void {
  minLevel = level;
}

export function recentLogs(): LogEntry[] {
  return [...ring];
}

export function log(
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {}
): void {
  const entry: LogEntry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...redact(fields),
  };
  if (LEVEL_ORDER[level] >= LEVEL_ORDER[minLevel]) {
    process.stdout.write(JSON.stringify(entry) + '\n');
  }
  ring.push(entry);
  if (ring.length > RING_CAPACITY) {
    ring.splice(0, ring.length - RING_CAPACITY);
  }
}

/**
 * A Baileys ILogger view over the same sink. Baileys logs a LOT at
 * info (every binary frame); 'warn' is the right default, 'debug' for
 * WORKER_DEBUG=true. `child()` is how Baileys namespaces its loggers.
 */
export function baileysLogger(debug: boolean): ILogger {
  const level: LogLevel = debug ? 'debug' : 'warn';
  const emit =
    (lvl: LogLevel) =>
    (obj: unknown, msg?: unknown, ...args: unknown[]) => {
      // pino call shape: (mergeObject, message, ...interpolation)
      const fields: Record<string, unknown> =
        obj && typeof obj === 'object' && !Array.isArray(obj)
          ? { ...(obj as Record<string, unknown>) }
          : {};
      const message =
        typeof msg === 'string' ? msg : typeof obj === 'string' ? obj : '';
      log(lvl, `baileys:${message || 'log'}`, {
        ...fields,
        ...(args.length && typeof args[0] === 'string'
          ? { detail: args[0] }
          : {}),
      });
    };
  const l = {
    level,
    trace: emit('trace'),
    debug: emit('debug'),
    info: emit('info'),
    warn: emit('warn'),
    error: emit('error'),
    child: () => baileysLogger(debug),
  };
  return l as unknown as ILogger;
}
