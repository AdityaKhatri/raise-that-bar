import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, it } from 'vitest';
import {
  assertFails, assertSucceeds, initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  collection, deleteDoc, doc, getDoc, getDocs, query, setDoc, Timestamp, updateDoc, where,
} from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';

// Profile and invite rows of the test matrix in docs/spec/subscriptions.md §4a.
// Data-subcollection rows are in data.test.ts.

let env: RulesTestEnvironment;

const DAY = 24 * 60 * 60 * 1000;
const future = Timestamp.fromMillis(Date.now() + 30 * DAY);
const both = { workout: true, nutrition: true };

function base(role: string, status: string, extra: Record<string, unknown> = {}) {
  return {
    email: `${role}@example.com`, displayName: role, role, status,
    expiresAt: future, modules: both, source: 'self-signup', createdAt: Timestamp.now(), ...extra,
  };
}

const PROFILES: Record<string, Record<string, unknown>> = {
  alice: base('personal', 'active'),
  bob: base('personal', 'pending', { expiresAt: null }),
  trainerX: base('trainer', 'active', { planModules: both, seatLimit: 5 }),
  trainerY: base('trainer', 'active', { planModules: both, seatLimit: 5 }),
  traineeT1: base('trainee', 'active', { trainerId: 'trainerX', trainerStatus: 'active', trainerExpiresAt: future, trainerPlanModules: both }),
  traineeT2: base('trainee', 'active', { trainerId: 'trainerY', trainerStatus: 'active', trainerExpiresAt: future, trainerPlanModules: both }),
  // Has an open, unaccepted invite from trainerX.
  carol: base('personal', 'active'),
  // Former trainee of trainerX, removed: personal + pending, trainerId cleared.
  dave: base('personal', 'pending', { expiresAt: future }),
  // Admin rights come from the profile role (spec §3, "Admin role").
  adminUser: base('admin', 'active', { expiresAt: null }),
  disabledAdmin: base('admin', 'disabled', { expiresAt: null }),
};

const db = (uid: string | null, claims: Record<string, unknown> = {}): Firestore =>
  (uid ? env.authenticatedContext(uid, claims) : env.unauthenticatedContext()).firestore() as unknown as Firestore;
const admin = () => db('adminUser');

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({
    projectId: 'demo-raise-that-bar',
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host, port: Number(port) },
  });
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const fs = ctx.firestore() as unknown as Firestore;
    for (const [uid, p] of Object.entries(PROFILES)) await setDoc(doc(fs, 'users', uid), p);
    await setDoc(doc(fs, 'users', 'alice', 'sessions', 's1'), { id: 's1', updatedAt: 1 });
    await setDoc(doc(fs, 'invites', 'inv1'), {
      tokenHash: 'x', status: 'open', role: 'trainee', invitedBy: 'trainerX', trainerId: 'trainerX',
      modules: both, accessExpiresAt: future, linkExpiresAt: future, emailHint: 'carol@example.com', createdAt: Timestamp.now(),
    });
  });
});

afterAll(async () => {
  await env?.cleanup();
});

describe('unauthenticated', () => {
  it('cannot read a profile', async () => { await assertFails(getDoc(doc(db(null), 'users', 'alice'))); });
  it('cannot list profiles', async () => { await assertFails(getDocs(collection(db(null), 'users'))); });
  it('cannot read user data', async () => { await assertFails(getDoc(doc(db(null), 'users', 'alice', 'sessions', 's1'))); });
  it('cannot read invites', async () => { await assertFails(getDoc(doc(db(null), 'invites', 'inv1'))); });
  it('cannot create a profile', async () => { await assertFails(setDoc(doc(db(null), 'users', 'mallory'), base('admin', 'active'))); });
});

describe('own profile', () => {
  it('active user reads own profile', async () => { await assertSucceeds(getDoc(doc(db('alice'), 'users', 'alice'))); });
  it('pending user reads own profile', async () => { await assertSucceeds(getDoc(doc(db('bob'), 'users', 'bob'))); });
  it('new user reads own not-yet-created profile (first gate snapshot)', async () => {
    await assertSucceeds(getDoc(doc(db('newbie'), 'users', 'newbie')));
  });
});

describe('other users', () => {
  it('user A cannot read user B profile', async () => { await assertFails(getDoc(doc(db('alice'), 'users', 'bob'))); });
  it('user A cannot read user B data', async () => { await assertFails(getDoc(doc(db('bob'), 'users', 'alice', 'sessions', 's1'))); });
  it('user cannot list all profiles', async () => { await assertFails(getDocs(collection(db('alice'), 'users'))); });
});

describe('trainer', () => {
  it('reads own trainee profile', async () => { await assertSucceeds(getDoc(doc(db('trainerX'), 'users', 'traineeT1'))); });
  it('lists own trainees with where role == trainee and trainerId == me', async () => {
    const fs = db('trainerX');
    await assertSucceeds(getDocs(query(collection(fs, 'users'), where('role', '==', 'trainee'), where('trainerId', '==', 'trainerX'))));
  });
  it('a list query on trainerId alone is denied (rules cannot prove role == trainee)', async () => {
    const fs = db('trainerX');
    await assertFails(getDocs(query(collection(fs, 'users'), where('trainerId', '==', 'trainerX'))));
  });
  it('cannot read a trainee of another trainer', async () => { await assertFails(getDoc(doc(db('trainerX'), 'users', 'traineeT2'))); });
  it('cannot list another trainer\'s trainees', async () => {
    const fs = db('trainerX');
    await assertFails(getDocs(query(collection(fs, 'users'), where('role', '==', 'trainee'), where('trainerId', '==', 'trainerY'))));
  });
  it('cannot read a personal user with an open, unaccepted invite', async () => {
    await assertFails(getDoc(doc(db('trainerX'), 'users', 'carol')));
  });
  it('former trainer cannot read ex-trainee after removal', async () => {
    await assertFails(getDoc(doc(db('trainerX'), 'users', 'dave')));
  });
  it('cannot read another trainer\'s profile', async () => { await assertFails(getDoc(doc(db('trainerX'), 'users', 'trainerY'))); });
});

describe('trainee', () => {
  it('cannot read own trainer\'s profile', async () => { await assertFails(getDoc(doc(db('traineeT1'), 'users', 'trainerX'))); });
  it('cannot read other trainees', async () => { await assertFails(getDoc(doc(db('traineeT1'), 'users', 'traineeT2'))); });
  it('cannot list fellow trainees', async () => {
    const fs = db('traineeT1');
    await assertFails(getDocs(query(collection(fs, 'users'), where('role', '==', 'trainee'), where('trainerId', '==', 'trainerX'))));
  });
});

describe('admin', () => {
  it('reads any profile', async () => {
    for (const uid of Object.keys(PROFILES)) await assertSucceeds(getDoc(doc(admin(), 'users', uid)));
  });
  it('lists all profiles', async () => { await assertSucceeds(getDocs(collection(admin(), 'users'))); });
  it('cannot read user data subcollections', async () => {
    await assertFails(getDoc(doc(admin(), 'users', 'alice', 'sessions', 's1')));
  });
  it('the admin custom claim alone is not admin', async () => {
    await assertFails(getDoc(doc(db('alice', { admin: true }), 'users', 'bob')));
    await assertFails(getDocs(collection(db('alice', { admin: true }), 'users')));
  });
  it('a disabled admin profile is not admin', async () => {
    await assertFails(getDoc(doc(db('disabledAdmin'), 'users', 'bob')));
    await assertFails(getDocs(collection(db('disabledAdmin'), 'users')));
  });
  it('a signed-in user with no profile is not admin', async () => {
    await assertFails(getDoc(doc(db('nobody'), 'users', 'bob')));
  });
});

describe('invites: read by admin and inviter, written by functions only', () => {
  it('the inviter reads their invite and lists their invites', async () => {
    await assertSucceeds(getDoc(doc(db('trainerX'), 'invites', 'inv1')));
    await assertSucceeds(getDocs(query(collection(db('trainerX'), 'invites'), where('invitedBy', '==', 'trainerX'))));
  });
  it('admin reads and lists every invite', async () => {
    await assertSucceeds(getDoc(doc(admin(), 'invites', 'inv1')));
    await assertSucceeds(getDocs(collection(admin(), 'invites')));
  });
  it('the invitee cannot read the invite (they use the link through functions)', async () => {
    await assertFails(getDoc(doc(db('carol'), 'invites', 'inv1')));
  });
  it('another trainer cannot read or list it', async () => {
    await assertFails(getDoc(doc(db('trainerY'), 'invites', 'inv1')));
    await assertFails(getDocs(collection(db('trainerY'), 'invites')));
  });
  it('a trainer cannot list invites without filtering on themselves', async () => {
    await assertFails(getDocs(collection(db('trainerX'), 'invites')));
  });
  it('a disabled admin cannot read invites', async () => {
    await assertFails(getDoc(doc(db('disabledAdmin'), 'invites', 'inv1')));
  });

  const actors: [string, () => Firestore][] = [
    ['personal user', () => db('carol')],
    ['trainer', () => db('trainerX')],
    ['admin', admin],
  ];
  for (const [name, fs] of actors) {
    it(`${name} cannot create an invite`, async () => { await assertFails(setDoc(doc(fs(), 'invites', 'inv2'), { status: 'open' })); });
    it(`${name} cannot update an invite`, async () => { await assertFails(updateDoc(doc(fs(), 'invites', 'inv1'), { status: 'accepted' })); });
    it(`${name} cannot delete an invite`, async () => { await assertFails(deleteDoc(doc(fs(), 'invites', 'inv1'))); });
  }
});

describe('profile writes: Cloud Functions only', () => {
  it('owner cannot update own profile', async () => {
    await assertFails(updateDoc(doc(db('alice'), 'users', 'alice'), { expiresAt: Timestamp.fromMillis(Date.now() + 999 * DAY) }));
  });
  it('pending user cannot approve themselves', async () => {
    await assertFails(updateDoc(doc(db('bob'), 'users', 'bob'), { status: 'active' }));
  });
  it('new user cannot create own profile', async () => {
    await assertFails(setDoc(doc(db('newbie'), 'users', 'newbie'), base('personal', 'active')));
  });
  it('owner cannot delete own profile', async () => { await assertFails(deleteDoc(doc(db('alice'), 'users', 'alice'))); });
  it('trainer cannot write own trainee profile', async () => {
    await assertFails(updateDoc(doc(db('trainerX'), 'users', 'traineeT1'), { modules: both }));
  });
  it('trainer cannot link a user by writing trainerId', async () => {
    await assertFails(updateDoc(doc(db('trainerX'), 'users', 'carol'), { trainerId: 'trainerX', role: 'trainee' }));
  });
  it('admin cannot write a profile from the client', async () => {
    await assertFails(updateDoc(doc(admin(), 'users', 'bob'), { status: 'active' }));
  });
});

describe('default deny', () => {
  it('pending user cannot write own data', async () => {
    await assertFails(setDoc(doc(db('bob'), 'users', 'bob', 'sessions', 's1'), { id: 's1', updatedAt: 1 }));
  });
  it('subcollections without rules are denied (programs)', async () => {
    await assertFails(setDoc(doc(db('alice'), 'users', 'alice', 'programs', 'p1'), { assignedBy: null, updatedAt: 1 }));
  });
  it('unknown top-level collections are denied', async () => {
    await assertFails(getDoc(doc(db('alice'), 'anything', 'x')));
    await assertFails(setDoc(doc(db('alice'), 'anything', 'x'), { a: 1 }));
  });
});
