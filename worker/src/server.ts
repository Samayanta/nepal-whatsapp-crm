// The worker's internal HTTP API (contract: src/lib/messaging/
// worker-client.ts). Bearer WORKER_API_SECRET, bind to the compose
// network — never published. Responses are the shared types.

import type { Server, IncomingMessage } from 'node:http';
import { createServer } from 'node:http';
import { MessagingError } from '@/lib/messaging/adapter';
import type { SendRequest } from '@/lib/messaging/types';

export interface WorkerServerDeps {
  secret: string;
  engine: {
    connectionInfo(): import('@/lib/messaging/types').ConnectionInfo;
    pair(): Promise<{ qr: string }>;
    logout(): Promise<void>;
    resetSession(): Promise<void>;
  };
  sendAdapter: import('./send').BaileysSendAdapter;
}

const MAX_BODY_BYTES = 32 * 1024 * 1024;

export function startWorkerServer(
  port: number,
  deps: WorkerServerDeps
): { server: Server } {
  const server = createServer(async (req, res) => {
    try {
      if (!authorized(req, deps.secret)) {
        return json(res, 401, {
          error: {
            code: 'unauthorized',
            message: 'Missing or invalid bearer token.',
          },
        });
      }
      const url = new URL(req.url ?? '/', 'http://worker');

      if (req.method === 'GET' && url.pathname === '/status') {
        return json(res, 200, deps.engine.connectionInfo());
      }
      if (req.method === 'POST' && url.pathname === '/pair') {
        return json(res, 200, await deps.engine.pair());
      }
      if (req.method === 'POST' && url.pathname === '/logout') {
        await deps.engine.logout();
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.method === 'POST' && url.pathname === '/reset') {
        await deps.engine.resetSession();
        res.writeHead(204);
        res.end();
        return;
      }
      if (req.method === 'POST' && url.pathname === '/send') {
        const body = (await readBody(req)) as SendRequest;
        const result = await deps.sendAdapter.send(body);
        return json(res, 200, result);
      }
      if (req.method === 'POST' && url.pathname === '/reaction') {
        const body = await readBody(req);
        const result = await deps.sendAdapter.sendReaction(body);
        return json(res, 200, result);
      }
      return json(res, 404, {
        error: { code: 'bad_request', message: 'Unknown route.' },
      });
    } catch (err) {
      const me =
        err instanceof MessagingError
          ? err
          : new MessagingError(
              'provider_error',
              err instanceof Error ? err.message : 'Worker error.'
            );
      return json(res, httpStatusOf(me), {
        error: { code: me.code, message: me.message },
      });
    }
  });

  server.listen(port, '127.0.0.1');
  return { server };
}

function authorized(req: IncomingMessage, secret: string): boolean {
  const header = req.headers.authorization ?? '';
  if (!header.startsWith('Bearer ')) return false;
  const token = header.slice(7).trim();
  if (!token || token.length !== secret.length) return false;
  // Constant-time-ish compare.
  let diff = 0;
  for (let i = 0; i < token.length; i++) {
    diff |= token.charCodeAt(i) ^ secret.charCodeAt(i);
  }
  return diff === 0;
}

function httpStatusOf(err: MessagingError): number {
  switch (err.code) {
    case 'bad_request':
      return 400;
    case 'not_paired':
    case 'not_connected':
      return 409;
    case 'recipient_not_found':
      return 422;
    case 'unsupported':
      return 400;
    default:
      return 502;
  }
}

function json(
  res: import('node:http').ServerResponse,
  status: number,
  body: unknown
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(payload);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).byteLength;
    if (size > MAX_BODY_BYTES) {
      throw new MessagingError('bad_request', 'Request body too large.');
    }
    chunks.push(chunk as Buffer);
  }
  if (chunks.length === 0) {
    throw new MessagingError('bad_request', 'A JSON body is required.');
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new MessagingError('bad_request', 'Invalid JSON body.');
  }
}
