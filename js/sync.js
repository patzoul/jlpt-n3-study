// Cross-device sync.
//
// Progress is encrypted in the browser with a key derived from your passphrase,
// so the server stores an opaque blob and never sees what you are studying.
// The passphrase also derives the storage id, so two devices with the same
// passphrase find the same record without any account or login.
//
// Syncing is a MERGE, never a copy. Two devices that both studied offline have
// each seen reviews the other has not; overwriting either one would throw away
// real answers and corrupt the schedule. See mergeState.

import * as store from './store.js';

const KDF_SALT = 'jlpt-n3-study/v1';
const KDF_ITERATIONS = 150000;
const MAX_PAYLOAD_BYTES = 20 * 1024 * 1024;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

let credentials = null; // { id, key }

// ------------------------------------------------------------------- crypto

export async function deriveCredentials(passphrase) {
  const material = await crypto.subtle.importKey(
    'raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: encoder.encode(KDF_SALT),
      iterations: KDF_ITERATIONS,
      hash: 'SHA-256',
    },
    material,
    512
  );

  const bytes = new Uint8Array(bits);
  // First half names the record, second half encrypts it. The server only ever
  // sees the id, which reveals nothing about the passphrase.
  const id = [...bytes.slice(0, 16)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
  const key = await crypto.subtle.importKey(
    'raw', bytes.slice(32), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']
  );
  return { id, key };
}

/**
 * A short code naming the record a device syncs with, to compare by eye. Two
 * devices show the same code only when both passphrase and server match. It is
 * a hash, because the id itself would let anyone overwrite the record.
 */
export async function recordCode(endpoint, id) {
  const server = new URL(endpoint).href.replace(/\/$/, '');
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`${server}|${id}`));
  const hex = [...new Uint8Array(digest).slice(0, 3)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  return `${hex.slice(0, 3)}-${hex.slice(3)}`;
}

export async function encrypt(key, payload) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(payload))
  );
  const combined = new Uint8Array(iv.length + ciphertext.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(ciphertext), iv.length);
  return combined;
}

export async function decrypt(key, bytes) {
  const iv = bytes.slice(0, 12);
  const data = bytes.slice(12);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
  return JSON.parse(decoder.decode(plaintext));
}

// -------------------------------------------------------------------- merge

/**
 * How recently a progress record was touched. Records that have never been
 * reviewed fall back to when they were started.
 */
function progressTime(record) {
  return record.lastReviewedAt || record.startedAt || 0;
}

function reviewKey(entry) {
  return `${entry.subjectId}|${entry.kind}|${entry.at}`;
}

/**
 * Combine two snapshots without losing work from either side.
 *
 * Every rule here is chosen so that a device which has been offline can never
 * erase reviews done elsewhere:
 *  - progress: the more recently reviewed record wins, so the later session's
 *    SRS stage and due date survive;
 *  - reviews: a union, because both logs are records of things that genuinely
 *    happened;
 *  - daily counters: the maximum, so caps already spent are not handed back;
 *  - level and streak: whichever is further along;
 *  - your own meanings: card by card, the later edit wins.
 */
export function mergeState(local, remote) {
  if (!remote) {
    return { ...local, changed: false };
  }

  const progress = new Map();
  for (const record of local.progress || []) {
    progress.set(record.id, record);
  }
  let changed = false;
  for (const record of remote.progress || []) {
    const mine = progress.get(record.id);
    if (!mine) {
      progress.set(record.id, record);
      changed = true;
    } else if (progressTime(record) > progressTime(mine)) {
      progress.set(record.id, record);
      changed = true;
    }
  }

  const reviews = new Map();
  for (const entry of local.reviews || []) {
    reviews.set(reviewKey(entry), entry);
  }
  for (const entry of remote.reviews || []) {
    const key = reviewKey(entry);
    if (!reviews.has(key)) {
      reviews.set(key, entry);
      changed = true;
    }
  }

  const daily = { ...(local.daily || {}) };
  for (const [date, counts] of Object.entries(remote.daily || {})) {
    const mine = daily[date];
    if (!mine) {
      daily[date] = counts;
      continue;
    }
    daily[date] = {
      newStarted: Math.max(mine.newStarted || 0, counts.newStarted || 0),
      reviewsDone: Math.max(mine.reviewsDone || 0, counts.reviewsDone || 0),
    };
    // A boost only grows during its day, so the larger one is the latest.
    const boost = Math.max(mine.boost || 0, counts.boost || 0);
    if (boost) daily[date].boost = boost;
  }

  const localStreak = local.streak || { count: 0, lastDate: null };
  const remoteStreak = remote.streak || { count: 0, lastDate: null };
  const streak =
    (remoteStreak.lastDate || '') > (localStreak.lastDate || '')
      ? remoteStreak
      : (remoteStreak.lastDate === localStreak.lastDate
          ? { ...localStreak, count: Math.max(localStreak.count, remoteStreak.count) }
          : localStreak);

  const meaningEdits = store.mergeMeaningEdits(local.meaningEdits, remote.meaningEdits);
  for (const [id, edit] of Object.entries(remote.meaningEdits || {})) {
    if (meaningEdits[id] === edit && (local.meaningEdits || {})[id] !== edit) {
      changed = true;
    }
  }

  // Settings are a preference, not a record of events, so the newer edit wins.
  const settings = (remote.updatedAt || 0) > (local.updatedAt || 0)
    ? { ...local.settings, ...remote.settings }
    : local.settings;

  return {
    progress: [...progress.values()],
    reviews: [...reviews.values()].sort((a, b) => a.at - b.at),
    daily,
    streak,
    settings,
    level: Math.max(local.level || 1, remote.level || 1),
    meaningEdits,
    updatedAt: Math.max(local.updatedAt || 0, remote.updatedAt || 0),
    changed,
  };
}

/**
 * Does the merged state hold anything the server's copy lacks?
 *
 * The server can hand out a copy that is up to a minute old. A device with
 * nothing of its own to add must not write that copy back, or it would undo
 * whatever another device uploaded in the meantime.
 */
export function addsToRemote(merged, remote) {
  if (!remote) {
    return true;
  }

  const theirs = new Map((remote.progress || []).map((record) => [record.id, record]));
  for (const record of merged.progress) {
    const known = theirs.get(record.id);
    if (!known || progressTime(record) > progressTime(known)) {
      return true;
    }
  }

  const logged = new Set((remote.reviews || []).map(reviewKey));
  if (merged.reviews.some((entry) => !logged.has(reviewKey(entry)))) {
    return true;
  }

  for (const [date, counts] of Object.entries(merged.daily)) {
    const known = (remote.daily || {})[date];
    if (!known || ['newStarted', 'reviewsDone', 'boost'].some(
      (field) => (counts[field] || 0) > (known[field] || 0)
    )) {
      return true;
    }
  }

  const streak = remote.streak || { count: 0, lastDate: null };
  if ((merged.streak.lastDate || '') > (streak.lastDate || '')
    || (merged.streak.lastDate === streak.lastDate && merged.streak.count > streak.count)) {
    return true;
  }

  if (merged.level > (remote.level || 1)) {
    return true;
  }

  const settings = remote.settings || {};
  if (Object.entries(merged.settings || {}).some(([name, value]) => settings[name] !== value)) {
    return true;
  }

  return Object.entries(merged.meaningEdits).some(([id, edit]) => {
    const known = (remote.meaningEdits || {})[id];
    return !known || (edit.updatedAt || 0) > (known.updatedAt || 0);
  });
}

/** How long ago a sync happened, in words. */
export function timeAgo(timestamp, now = Date.now()) {
  if (!timestamp) {
    return 'never';
  }
  const minutes = Math.floor((now - timestamp) / 60000);
  if (minutes < 1) {
    return 'less than a minute ago';
  }
  const [value, unit] = minutes < 60 ? [minutes, 'minute']
    : minutes < 1440 ? [Math.floor(minutes / 60), 'hour']
      : [Math.floor(minutes / 1440), 'day'];
  return `${value} ${unit}${value === 1 ? '' : 's'} ago`;
}

// ------------------------------------------------------------------ transport

async function request(endpoint, id, method, body) {
  const url = `${endpoint.replace(/\/$/, '')}/state/${id}`;
  let response;
  try {
    response = await fetch(url, {
      method,
      body,
      headers: body ? { 'Content-Type': 'application/octet-stream' } : undefined,
    });
  } catch (error) {
    // The browser's own wording ("Load failed" on an iPhone) explains nothing.
    throw new Error('Could not reach the sync server. Check your internet connection.');
  }
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Sync server returned ${response.status}.`);
  }
  return response;
}

// --------------------------------------------------------------------- API

export async function getConfig() {
  return store.getSyncConfig();
}

export async function configure({ endpoint, passphrase }) {
  if (!endpoint || !passphrase) {
    throw new Error('Both a server address and a passphrase are required.');
  }
  if (passphrase.length < 12) {
    throw new Error(
      'Use a passphrase of at least 12 characters — it is the only thing '
      + 'protecting your data.'
    );
  }
  credentials = await deriveCredentials(passphrase);
  await store.saveSyncConfig({
    endpoint: endpoint.replace(/\/$/, ''),
    passphrase,
    lastSyncedAt: null,
  });
  return credentials.id;
}

export async function disable() {
  credentials = null;
  await store.saveSyncConfig(null);
}

async function ensureCredentials(config) {
  if (!credentials) {
    credentials = await deriveCredentials(config.passphrase);
  }
  return credentials;
}

export function isConfigured(config) {
  return Boolean(config && config.endpoint && config.passphrase);
}

/**
 * Pull, merge, save locally, and push the result back if it adds anything.
 * Returns a short summary for the UI.
 *
 * A mistyped passphrase is not an error: it simply names a record nobody has
 * used yet. confirmNew, if given, is asked before such a record is started;
 * when it answers no, nothing is uploaded and { cancelled: true } comes back.
 */
export async function sync({ confirmNew } = {}) {
  const config = await store.getSyncConfig();
  if (!isConfigured(config)) {
    throw new Error('Sync is not set up yet.');
  }
  const { id, key } = await ensureCredentials(config);

  const local = await store.snapshot();

  let remote = null;
  const response = await request(config.endpoint, id, 'GET');
  if (response) {
    try {
      remote = await decrypt(key, new Uint8Array(await response.arrayBuffer()));
    } catch (error) {
      throw new Error(
        'Could not decrypt the stored data. The passphrase probably differs '
        + 'from the one used on your other device.'
      );
    }
  }

  if (!remote && confirmNew && !(await confirmNew())) {
    return { cancelled: true };
  }

  const merged = mergeState(local, remote);
  if (merged.changed) {
    await store.applySnapshot(merged);
  }

  if (addsToRemote(merged, remote)) {
    const payload = await encrypt(key, {
      progress: merged.progress,
      reviews: merged.reviews,
      daily: merged.daily,
      streak: merged.streak,
      settings: merged.settings,
      level: merged.level,
      meaningEdits: merged.meaningEdits,
      updatedAt: Date.now(),
    });
    if (payload.byteLength > MAX_PAYLOAD_BYTES) {
      throw new Error('Your history is too large to sync in one request.');
    }
    await request(config.endpoint, id, 'PUT', payload);
  }

  const syncedAt = Date.now();
  const code = await recordCode(config.endpoint, id);
  await store.saveSyncConfig({ ...config, lastSyncedAt: syncedAt, code });

  return {
    syncedAt,
    pulledChanges: merged.changed,
    subjects: merged.progress.length,
    reviews: merged.reviews.length,
  };
}

/**
 * Background sync, used after a study session; never throws. A failure comes
 * back as { error } so the app can say so instead of looking up to date.
 */
export async function syncQuietly() {
  try {
    const config = await store.getSyncConfig();
    if (!isConfigured(config)) {
      return null;
    }
    return await sync();
  } catch (error) {
    console.warn('Background sync failed; will retry later.', error);
    return { error: error.message };
  }
}
