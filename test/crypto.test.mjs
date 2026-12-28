// The encryption that keeps study data unreadable to the sync server, and the
// id derivation that lets two devices find the same record without an account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';

if (!globalThis.crypto) {
  globalThis.crypto = webcrypto;
}

const { deriveCredentials, encrypt, decrypt, recordCode } = await import('../js/sync.js');

const PASSPHRASE = 'correct horse battery staple';

test('the same passphrase derives the same id on every device', async () => {
  const a = await deriveCredentials(PASSPHRASE);
  const b = await deriveCredentials(PASSPHRASE);
  assert.equal(a.id, b.id);
  assert.match(a.id, /^[0-9a-f]{32}$/, 'must match the Worker route pattern');
});

test('a different passphrase derives a different id', async () => {
  const a = await deriveCredentials(PASSPHRASE);
  const b = await deriveCredentials(`${PASSPHRASE}!`);
  assert.notEqual(a.id, b.id);
});

test('a payload round-trips through encryption', async () => {
  const { key } = await deriveCredentials(PASSPHRASE);
  const payload = {
    progress: [{ id: 'k-王', stage: 4, nextReviewAt: 1234567890 }],
    reviews: [{ subjectId: 'k-王', kind: 'meaning', correct: true, at: 1 }],
    level: 7,
  };
  const restored = await decrypt(key, await encrypt(key, payload));
  assert.deepEqual(restored, payload);
});

test('the ciphertext does not leak what is being studied', async () => {
  const { key } = await deriveCredentials(PASSPHRASE);
  const bytes = await encrypt(key, { progress: [{ id: 'k-王', stage: 4 }] });
  const asText = Buffer.from(bytes).toString('binary');
  assert.ok(!asText.includes('progress'), 'field names must not be visible');
  assert.ok(!asText.includes('stage'), 'field names must not be visible');
});

test('encrypting twice gives different ciphertext', async () => {
  const { key } = await deriveCredentials(PASSPHRASE);
  const payload = { level: 3 };
  const first = Buffer.from(await encrypt(key, payload));
  const second = Buffer.from(await encrypt(key, payload));
  assert.notDeepEqual(first, second, 'a fresh IV must be used each time');
});

test('the wrong passphrase cannot decrypt', async () => {
  const mine = await deriveCredentials(PASSPHRASE);
  const theirs = await deriveCredentials('some other passphrase entirely');
  const bytes = await encrypt(mine.key, { level: 9 });
  await assert.rejects(() => decrypt(theirs.key, bytes));
});

test('tampered ciphertext is rejected rather than silently accepted', async () => {
  const { key } = await deriveCredentials(PASSPHRASE);
  const bytes = await encrypt(key, { level: 9 });
  bytes[bytes.length - 1] ^= 0xff;
  await assert.rejects(() => decrypt(key, bytes), 'AES-GCM must catch this');
});

// The matching code people compare between devices.
test('the matching code is the same only for the same record', async () => {
  const server = 'https://sync.example.workers.dev';
  const { id } = await deriveCredentials('correct horse battery');
  const code = await recordCode(server, id);
  assert.match(code, /^[0-9A-F]{3}-[0-9A-F]{3}$/);
  assert.equal(await recordCode(`${server}/`, id), code, 'a trailing slash is the same server');
  assert.equal(await recordCode('https://Sync.Example.workers.dev', id), code, 'so is its case');
  assert.notEqual(await recordCode('https://other.example.workers.dev', id), code);

  for (const typo of ['correct horse battery ', 'Correct horse battery']) {
    const other = await deriveCredentials(typo);
    assert.notEqual(await recordCode(server, other.id), code, JSON.stringify(typo));
  }
});

test('the matching code does not give away the record id', async () => {
  const { id } = await deriveCredentials('correct horse battery');
  const code = (await recordCode('https://sync.example.workers.dev', id)).replace('-', '');
  assert.ok(!id.toUpperCase().includes(code));
});
