import 'server-only';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Encryption for third-party API keys stored in Firestore (AES-256-GCM). The key comes from
// INTEGRATIONS_ENCRYPTION_KEY (32 bytes, base64: `openssl rand -base64 32`), lives only on the
// server, and is never stored with the data. Each secret is bound to its user (additional
// authenticated data), so a ciphertext copied to another user's document won't decrypt.
//
// Stored format: "v1:<iv>:<auth tag>:<ciphertext>" (base64 parts).

function masterKey(): Buffer {
  const raw = process.env.INTEGRATIONS_ENCRYPTION_KEY;
  if (!raw) throw new Error('Missing INTEGRATIONS_ENCRYPTION_KEY: add a 32-byte base64 key to your server environment (openssl rand -base64 32).');
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new Error('INTEGRATIONS_ENCRYPTION_KEY must be 32 bytes, base64-encoded (openssl rand -base64 32).');
  return key;
}

export function encryptSecret(plain: string, uid: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', masterKey(), iv);
  cipher.setAAD(Buffer.from(uid, 'utf8'));
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}

export function decryptSecret(stored: string, uid: string): string {
  const [version, iv, tag, data] = stored.split(':');
  if (version !== 'v1' || !iv || !tag || !data) throw new Error('Unreadable stored secret.');
  const decipher = createDecipheriv('aes-256-gcm', masterKey(), Buffer.from(iv, 'base64'));
  decipher.setAAD(Buffer.from(uid, 'utf8'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}
