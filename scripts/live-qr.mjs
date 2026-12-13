// Standalone Baileys QR pairing tool (NOT the product worker — the
// worker's sessions live in Supabase; this one keeps them in
// .qr-auth/ next to the repo).
//
// What it's for: proving the engine's WhatsApp Web connectivity from
// this checkout, and giving an operator a QR to scan when there is no
// Supabase to pair against. Run:
//
//   npm run qr
//
// It prints the QR to the terminal (small terminals may prefer the
// PNG it writes next to it) and waits for a scan. Pairing once stores
// the session in .qr-auth/ — later runs reconnect without a QR. Scan
// "Log out" on the phone, or delete .qr-auth/, to start over.

import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const AUTH_DIR = path.join(HERE, '..', '.qr-auth');
const QR_PNG = '/home/z/my-project/download/whatsapp-qr.png';

mkdirSync(AUTH_DIR, { recursive: true });

// Baileys util, not a React hook despite the use* prefix.
// eslint-disable-next-line react-hooks/rules-of-hooks
const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

const sock = makeWASocket({
  auth: state,
  printQRInTerminal: false,
  browser: ['Nepal CRM', 'Chrome', '1.0.0'],
});

sock.ev.on('creds.update', saveCreds);

let qrCount = 0;
sock.ev.on('connection.update', (update) => {
  const { connection, lastDisconnect, qr } = update;

  if (qr) {
    qrCount += 1;
    // WhatsApp rotates the QR every ~20s; each one is valid ~60s+.
    writeFileSync(QR_PNG, '');
    QRCode.toFile(QR_PNG, qr, { margin: 1, width: 480 }, (err) => {
      if (err) console.error('[qr] PNG write failed:', err.message);
    });
    console.log(
      `[qr] #${qrCount} captured at ${new Date().toISOString()} → ${QR_PNG}`
    );
  }

  if (connection === 'open') {
    const me = sock.user?.id ?? 'unknown';
    console.log(`[conn] CONNECTED as ${me} — session stored in .qr-auth/`);
    console.log('[conn] Ctrl-C to exit (the pairing persists).');
  }

  if (connection === 'close') {
    const code = lastDisconnect?.error?.output?.statusCode;
    const loggedOut = code === DisconnectReason.loggedOut;
    console.log(
      `[conn] closed (${code ?? '?'}${loggedOut ? ' — logged out, delete .qr-auth/ to re-pair' : ''})`
    );
    if (loggedOut) process.exit(0);
    // Transient (440/408/…): the outer runner restarts — see below.
    process.exit(1);
  }
});

// Baileys exits the process on ECONNRESET unless this handler exists.
process.on('unhandledRejection', (err) => {
  console.error('[warn] unhandled rejection:', err?.message ?? err);
});

// Keep alive until Ctrl-C.
setInterval(() => {}, 60_000);
console.log('[qr] engine running — waiting for WhatsApp to issue a QR…');
