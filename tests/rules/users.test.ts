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

// Organizations (ADR 0005): orgA has two coaches (trainerX manager, trainerX2
// coach) and two clients; orgB has trainerY and one client.
function org(extra: Record<string, unknown> = {}) {
  return {
    name: 'Team', contactName: '', contactEmail: '', contactPhone: '', logo: null, status: 'active',
    expiresAt: future, planModules: both, seatLimit: 5, coachLimit: 3,
    createdAt: Timestamp.now(), createdBy: 'adminUser', updatedAt: Timestamp.now(), ...extra,
  };
}
const ORGS: Record<string, Record<string, unknown>> = { orgA: org(), orgB: org() };

const PROFILES: Record<string, Record<string, unknown>> = {
  alice: base('personal', 'active'),
  bob: base('personal', 'pending', { expiresAt: null }),
  trainerX: base('trainer', 'active', { expiresAt: null, orgId: 'orgA', orgRole: 'manager' }),
  trainerX2: base('trainer', 'active', { expiresAt: null, orgId: 'orgA', orgRole: 'coach' }),
  trainerY: base('trainer', 'active', { expiresAt: null, orgId: 'orgB', orgRole: 'manager' }),
  traineeT1: base('trainee', 'active', { orgId: 'orgA', leadCoachId: 'trainerX', leadCoachName: 'trainerX' }),
  traineeT3: base('trainee', 'active', { orgId: 'orgA', leadCoachId: 'trainerX2', leadCoachName: 'trainerX2' }),
  traineeT2: base('trainee', 'active', { orgId: 'orgB' }),
  // Has an open, unaccepted invite from trainerX.
  carol: base('personal', 'active'),
  // Former client of orgA, removed: personal + pending, orgId cleared.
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
    for (const [id, o] of Object.entries(ORGS)) await setDoc(doc(fs, 'orgs', id), o);
    await setDoc(doc(fs, 'users', 'alice', 'sessions', 's1'), { id: 's1', updatedAt: 1 });
    await setDoc(doc(fs, 'mailQuota', 'alice'), { date: '2026-12-22', count: 1 });
    await setDoc(doc(fs, 'pushTargets', 'alice'), { tokens: {}, timeZone: 'Asia/Kathmandu', water: true, food: true, comments: true, updatedAt: 1 });
    await setDoc(doc(fs, 'invites', 'inv1'), {
      tokenHash: 'x', status: 'open', role: 'trainee', invitedBy: 'trainerX', orgId: 'orgA',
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

describe('coach', () => {
  const orgQuery = (fs: Firestore, orgId: string) => query(collection(fs, 'users'), where('orgId', '==', orgId));
  it('reads a client of own org they lead', async () => { await assertSucceeds(getDoc(doc(db('trainerX'), 'users', 'traineeT1'))); });
  it('reads a client of own org led by another coach', async () => {
    await assertSucceeds(getDoc(doc(db('trainerX'), 'users', 'traineeT3')));
    await assertSucceeds(getDoc(doc(db('trainerX2'), 'users', 'traineeT1')));
  });
  it('reads a fellow coach profile', async () => { await assertSucceeds(getDoc(doc(db('trainerX2'), 'users', 'trainerX'))); });
  it('lists everyone in own org with where orgId == my org', async () => {
    await assertSucceeds(getDocs(orgQuery(db('trainerX'), 'orgA')));
    await assertSucceeds(getDocs(query(collection(db('trainerX2'), 'users'), where('orgId', '==', 'orgA'), where('role', '==', 'trainee'))));
  });
  it('cannot list profiles without filtering on own org', async () => {
    await assertFails(getDocs(query(collection(db('trainerX'), 'users'), where('role', '==', 'trainee'))));
  });
  it('cannot read a client of another org', async () => { await assertFails(getDoc(doc(db('trainerX'), 'users', 'traineeT2'))); });
  it('cannot list another org', async () => { await assertFails(getDocs(orgQuery(db('trainerX'), 'orgB'))); });
  it('cannot read a personal user with an open, unaccepted invite', async () => {
    await assertFails(getDoc(doc(db('trainerX'), 'users', 'carol')));
  });
  it('former coaches cannot read an ex-client after removal', async () => {
    await assertFails(getDoc(doc(db('trainerX'), 'users', 'dave')));
  });
  it('cannot read a coach of another org', async () => { await assertFails(getDoc(doc(db('trainerX'), 'users', 'trainerY'))); });
});

describe('client', () => {
  it('cannot read their coaches\' profiles', async () => {
    await assertFails(getDoc(doc(db('traineeT1'), 'users', 'trainerX')));
    await assertFails(getDoc(doc(db('traineeT1'), 'users', 'trainerX2')));
  });
  it('cannot read other clients', async () => {
    await assertFails(getDoc(doc(db('traineeT1'), 'users', 'traineeT3')));
    await assertFails(getDoc(doc(db('traineeT1'), 'users', 'traineeT2')));
  });
  it('cannot list fellow clients', async () => {
    await assertFails(getDocs(query(collection(db('traineeT1'), 'users'), where('orgId', '==', 'orgA'))));
  });
});

describe('orgs', () => {
  it('a client reads own org, not another', async () => {
    await assertSucceeds(getDoc(doc(db('traineeT1'), 'orgs', 'orgA')));
    await assertFails(getDoc(doc(db('traineeT1'), 'orgs', 'orgB')));
  });
  it('a coach reads own org, not another', async () => {
    await assertSucceeds(getDoc(doc(db('trainerX2'), 'orgs', 'orgA')));
    await assertFails(getDoc(doc(db('trainerX2'), 'orgs', 'orgB')));
  });
  it('a personal user reads no org', async () => { await assertFails(getDoc(doc(db('alice'), 'orgs', 'orgA'))); });
  it('admin reads and lists orgs', async () => {
    await assertSucceeds(getDoc(doc(admin(), 'orgs', 'orgB')));
    await assertSucceeds(getDocs(collection(admin(), 'orgs')));
  });
  it('nobody lists orgs but the admin', async () => {
    await assertFails(getDocs(collection(db('trainerX'), 'orgs')));
  });
  const writers: [string, () => Firestore][] = [
    ['manager', () => db('trainerX')], ['coach', () => db('trainerX2')], ['client', () => db('traineeT1')], ['admin', admin],
  ];
  for (const [name, fs] of writers) {
    it(`${name} cannot write an org doc`, async () => {
      await assertFails(updateDoc(doc(fs(), 'orgs', 'orgA'), { name: 'Mine' }));
      await assertFails(setDoc(doc(fs(), 'orgs', 'orgNew'), org()));
      await assertFails(deleteDoc(doc(fs(), 'orgs', 'orgA')));
    });
  }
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

describe('invites: read by admin, inviter and the org\'s coaches; written by functions only', () => {
  it('the inviter reads their invite and lists their invites', async () => {
    await assertSucceeds(getDoc(doc(db('trainerX'), 'invites', 'inv1')));
    await assertSucceeds(getDocs(query(collection(db('trainerX'), 'invites'), where('invitedBy', '==', 'trainerX'))));
  });
  it('another coach of the org reads and lists the org\'s invites', async () => {
    await assertSucceeds(getDoc(doc(db('trainerX2'), 'invites', 'inv1')));
    await assertSucceeds(getDocs(query(collection(db('trainerX2'), 'invites'), where('orgId', '==', 'orgA'))));
  });
  it('a client of the org cannot read its invites', async () => {
    await assertFails(getDoc(doc(db('traineeT1'), 'invites', 'inv1')));
  });
  it('admin reads and lists every invite', async () => {
    await assertSucceeds(getDoc(doc(admin(), 'invites', 'inv1')));
    await assertSucceeds(getDocs(collection(admin(), 'invites')));
  });
  it('the invitee cannot read the invite (they use the link through functions)', async () => {
    await assertFails(getDoc(doc(db('carol'), 'invites', 'inv1')));
  });
  it('a coach of another org cannot read or list it', async () => {
    await assertFails(getDoc(doc(db('trainerY'), 'invites', 'inv1')));
    await assertFails(getDocs(collection(db('trainerY'), 'invites')));
    await assertFails(getDocs(query(collection(db('trainerY'), 'invites'), where('orgId', '==', 'orgA'))));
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
  it('coach cannot link a user by writing orgId', async () => {
    await assertFails(updateDoc(doc(db('trainerX'), 'users', 'carol'), { orgId: 'orgA', role: 'trainee' }));
  });
  it('coach cannot change a fellow coach\'s org role', async () => {
    await assertFails(updateDoc(doc(db('trainerX'), 'users', 'trainerX2'), { orgRole: 'manager' }));
  });
  it('admin cannot write a profile from the client', async () => {
    await assertFails(updateDoc(doc(admin(), 'users', 'bob'), { status: 'active' }));
  });
});

describe('pushTargets: read by the owner, written by functions only', () => {
  it('owner reads their own', async () => { await assertSucceeds(getDoc(doc(db('alice'), 'pushTargets', 'alice'))); });
  it('others cannot read it, coaches and admins included', async () => {
    await assertFails(getDoc(doc(db('bob'), 'pushTargets', 'alice')));
    await assertFails(getDoc(doc(admin(), 'pushTargets', 'alice')));
    await assertFails(getDoc(doc(db(null), 'pushTargets', 'alice')));
  });
  it('owner cannot write it', async () => {
    await assertFails(updateDoc(doc(db('alice'), 'pushTargets', 'alice'), { water: false }));
    await assertFails(setDoc(doc(db('carol'), 'pushTargets', 'carol'), { tokens: {} }));
    await assertFails(deleteDoc(doc(db('alice'), 'pushTargets', 'alice')));
  });
});

describe('mailQuota: functions only', () => {
  it('nobody reads or writes it from a client, its owner and admins included', async () => {
    await assertFails(getDoc(doc(db('alice'), 'mailQuota', 'alice')));
    await assertFails(getDoc(doc(admin(), 'mailQuota', 'alice')));
    await assertFails(setDoc(doc(db('alice'), 'mailQuota', 'alice'), { date: '2026-12-22', count: 0 }));
    await assertFails(deleteDoc(doc(db('alice'), 'mailQuota', 'alice')));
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
