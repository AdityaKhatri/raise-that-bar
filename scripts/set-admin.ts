// Sets (or removes) the `admin: true` custom claim on one Firebase Auth user.
// Run locally, never in CI (spec §3).
//
// NOTE: nothing checks this claim today. Admin rights come from `role: 'admin'`
// and `status: 'active'` on the user's profile (ADR 0002). Kept for the planned
// sync of claim from role (spec §8, open items).
//
//   npm run set-admin -- <uid> --key ./service-account.json
//   npm run set-admin -- <uid> --revoke --key ./service-account.json
//   GOOGLE_APPLICATION_CREDENTIALS=./service-account.json npm run set-admin -- <uid>
//
// Against the emulator (no key needed):
//   FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 npm run set-admin -- <uid> --project demo-raise-that-bar
//
// The user must sign out and in again (or wait up to an hour) for the new
// token to carry the claim.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cert, initializeApp } from 'firebase-admin/app';
import type { AppOptions } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

function usage(msg?: string): never {
  if (msg) console.error(`Error: ${msg}\n`);
  console.error('Usage: npm run set-admin -- <uid> [--revoke] [--key <service-account.json>] [--project <id>]');
  process.exit(1);
}

const args = process.argv.slice(2);
let uid: string | undefined;
let keyPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
let projectId: string | undefined;
let revoke = false;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--revoke') revoke = true;
  else if (a === '--key') keyPath = args[++i] ?? usage('--key needs a path');
  else if (a === '--project') projectId = args[++i] ?? usage('--project needs an id');
  else if (a === '--help' || a === '-h') usage();
  else if (a.startsWith('--')) usage(`unknown option ${a}`);
  else if (!uid) uid = a;
  else usage('only one uid at a time');
}
if (!uid) usage('missing uid');

const emulator = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const options: AppOptions = {};
if (emulator) {
  options.projectId = projectId ?? 'demo-raise-that-bar';
} else {
  if (!keyPath) usage('pass --key or set GOOGLE_APPLICATION_CREDENTIALS');
  const key = JSON.parse(readFileSync(resolve(keyPath), 'utf8')) as { project_id: string };
  options.credential = cert(key as Parameters<typeof cert>[0]);
  options.projectId = projectId ?? key.project_id;
}

const auth = getAuth(initializeApp(options));
const user = await auth.getUser(uid);
const claims = { ...(user.customClaims ?? {}) };
if (revoke) delete claims.admin;
else claims.admin = true;
await auth.setCustomUserClaims(uid, claims);

console.log(
  `${revoke ? 'Removed' : 'Set'} admin claim for ${user.email ?? uid} (${uid}) on ${options.projectId}${emulator ? ' [emulator]' : ''}.`,
);
console.log('They must sign out and back in for the claim to reach their token.');
