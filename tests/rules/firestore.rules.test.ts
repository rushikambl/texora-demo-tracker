// Database rules, checked against the Firestore emulator. Run: npm run test:rules (needs Java).
import { readFileSync } from 'node:fs';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteField, doc, getDoc, getDocs, collection, query, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

let env: RulesTestEnvironment;
const USERS: Record<string, string> = {
  owner: 'owner', admin: 'admin', sales: 'sales', sales2: 'sales', demo: 'demo', support: 'support', partner: 'partner', viewer: 'viewer',
};
const scope = { assignedTo: 'sales', demoBy: 'demo', st: 'demo', refUid: 'partner' };

const as = (uid: string) => env.authenticatedContext(uid).firestore();

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-texora-rules',
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
afterAll(async () => { await env.cleanup(); });

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    for (const [uid, role] of Object.entries(USERS)) await setDoc(doc(db, 'users', uid), { name: uid, loginId: uid, role, active: true });
    await setDoc(doc(db, 'meta', 'owner'), { uid: 'owner' });
    await setDoc(doc(db, 'leads', 'L1'), { name: 'Ankit', ...scope, createdBy: 'sales', cd: null });
    await setDoc(doc(db, 'contacts', 'L1'), { ph: '9825000000', email: '', ...scope });
    await setDoc(doc(db, 'deals', 'L1'), { val: 50000, amt: null, pay: null, ...scope });
    // A lead saved before the split, phone still inline.
    await setDoc(doc(db, 'leads', 'OLD'), { name: 'Old', ph: '9825111111', val: 1000, st: 'call', assignedTo: 'owner' });
  });
});

describe('phone numbers', () => {
  it('Viewer cannot read them', async () => {
    await assertFails(getDoc(doc(as('viewer'), 'contacts', 'L1')));
    await assertFails(getDocs(collection(as('viewer'), 'contacts')));
  });
  it('the salesperson, demo giver and partner on the lead can', async () => {
    await assertSucceeds(getDocs(query(collection(as('sales'), 'contacts'), where('assignedTo', '==', 'sales'))));
    await assertSucceeds(getDocs(query(collection(as('demo'), 'contacts'), where('demoBy', '==', 'demo'))));
    await assertSucceeds(getDocs(query(collection(as('partner'), 'contacts'), where('refUid', '==', 'partner'))));
  });
  it('another salesperson cannot', async () => {
    await assertFails(getDoc(doc(as('sales2'), 'contacts', 'L1')));
  });
});

describe('money', () => {
  it('Demo specialists and partners cannot read it', async () => {
    await assertFails(getDoc(doc(as('demo'), 'deals', 'L1')));
    await assertFails(getDoc(doc(as('partner'), 'deals', 'L1')));
  });
  it('Viewer and the salesperson can', async () => {
    await assertSucceeds(getDoc(doc(as('viewer'), 'deals', 'L1')));
    await assertSucceeds(getDoc(doc(as('sales'), 'deals', 'L1')));
  });
  it('a salesperson can change the expected value but not the deal amount', async () => {
    await assertSucceeds(setDoc(doc(as('sales'), 'deals', 'L1'), { val: 60000, ...scope }, { merge: true }));
    await assertFails(setDoc(doc(as('sales'), 'deals', 'L1'), { amt: 1, ...scope }, { merge: true }));
  });
  it('a demo specialist cannot touch it, even while moving the stage', async () => {
    const db = as('demo');
    const b = writeBatch(db);
    b.update(doc(db, 'leads', 'L1'), { st: 'given' });
    b.set(doc(db, 'deals', 'L1'), { val: 1, ...scope, st: 'given' }, { merge: true });
    await assertFails(b.commit());
    const ok = writeBatch(db);
    ok.update(doc(db, 'leads', 'L1'), { st: 'given' });
    ok.set(doc(db, 'deals', 'L1'), { ...scope, st: 'given' }, { merge: true });
    await assertSucceeds(ok.commit());
  });
});

describe('the private copies follow the lead', () => {
  it('a salesperson cannot claim another lead by rewriting the copy', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'leads', 'L2'), { name: 'Other', st: 'call', assignedTo: 'owner' });
      await setDoc(doc(ctx.firestore(), 'contacts', 'L2'), { ph: '9825222222', assignedTo: 'owner', demoBy: null, st: 'call', refUid: null });
    });
    await assertFails(setDoc(doc(as('sales'), 'contacts', 'L2'), { assignedTo: 'sales', demoBy: null, st: 'call', refUid: null }, { merge: true }));
  });
  it('the copy must match the lead after the write', async () => {
    await assertFails(setDoc(doc(as('sales'), 'contacts', 'L1'), { ph: '1', ...scope, st: 'closed' }, { merge: true }));
  });
  it('a new lead from a salesperson saves with its copies', async () => {
    const db = as('sales');
    const b = writeBatch(db);
    const s = { assignedTo: 'sales', demoBy: null, st: 'call', refUid: null };
    b.set(doc(db, 'leads', 'N1'), { name: 'New', createdBy: 'sales', ...s });
    b.set(doc(db, 'contacts', 'N1'), { ph: '9825333333', email: '', ...s });
    b.set(doc(db, 'deals', 'N1'), { val: 5000, amt: null, pay: null, ...s });
    await assertSucceeds(b.commit());
  });
});

describe('leads never carry phone or money again', () => {
  it('a write that adds them is refused', async () => {
    await assertFails(updateDoc(doc(as('owner'), 'leads', 'L1'), { ph: '9825000000' }));
    await assertFails(setDoc(doc(as('owner'), 'leads', 'N2'), { name: 'X', st: 'call', val: 5 }));
  });
  it('moving old inline fields out is allowed for managers', async () => {
    const db = as('admin');
    const b = writeBatch(db);
    const s = { assignedTo: 'owner', demoBy: null, st: 'call', refUid: null };
    b.set(doc(db, 'contacts', 'OLD'), { ph: '9825111111', ...s }, { merge: true });
    b.set(doc(db, 'deals', 'OLD'), { val: 1000, ...s }, { merge: true });
    b.update(doc(db, 'leads', 'OLD'), { ph: deleteField(), val: deleteField() });
    await assertSucceeds(b.commit());
  });
});

describe('Texora firm on a lead', () => {
  it('a salesperson can record the firm once, but not move it', async () => {
    await assertSucceeds(updateDoc(doc(as('sales'), 'leads', 'L1'), { texoraFirm: '4821', texoraAt: 1 }));
    await assertFails(updateDoc(doc(as('sales'), 'leads', 'L1'), { texoraFirm: '9999' }));
    await assertSucceeds(updateDoc(doc(as('owner'), 'leads', 'L1'), { texoraFirm: '9999' }));
  });
  it('a demo specialist cannot set it', async () => {
    await assertFails(updateDoc(doc(as('demo'), 'leads', 'L1'), { texoraFirm: '4821' }));
  });
});

describe('company details', () => {
  it('everyone signed in reads them; only Owner and Admin save them', async () => {
    await assertSucceeds(getDoc(doc(as('viewer'), 'meta', 'settings')));
    await assertFails(setDoc(doc(as('sales'), 'meta', 'settings'), { company: 'X' }));
    await assertSucceeds(setDoc(doc(as('admin'), 'meta', 'settings'), { company: 'Texora' }));
  });
});

describe('custom roles', () => {
  const mods = { today: 0, leads: 0, pipeline: 0, agenda: 0, dashboard: 0, reports: 3, clients: 3, tickets: 3, billing: 1, masters: 0, team: 0, settings: 0 };
  const role = { name: 'Support lead', base: 'support', mods, createdAt: 1 };

  it('only the Owner can create or change a role', async () => {
    await assertSucceeds(setDoc(doc(as('owner'), 'roles', 'R1'), role));
    await assertFails(setDoc(doc(as('admin'), 'roles', 'R2'), role));
    await assertFails(setDoc(doc(as('sales'), 'roles', 'R3'), role));
  });
  it('a role can never be an Owner role', async () => {
    await assertFails(setDoc(doc(as('owner'), 'roles', 'R1'), { ...role, base: 'owner' }));
  });
  it('staff can read roles; partners cannot', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'roles', 'R1'), role); });
    await assertSucceeds(getDoc(doc(as('sales'), 'roles', 'R1')));
    await assertFails(getDoc(doc(as('partner'), 'roles', 'R1')));
  });
  it('a person gets a custom role only with its exact base and levels', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'roles', 'R1'), role); });
    const db = as('owner');
    await assertSucceeds(updateDoc(doc(db, 'users', 'sales'), { role: 'support', roleId: 'R1', mods }));
    await assertFails(updateDoc(doc(db, 'users', 'demo'), { role: 'admin', roleId: 'R1', mods }));
    await assertFails(updateDoc(doc(db, 'users', 'demo'), { role: 'support', roleId: 'R1', mods: { ...mods, billing: 3 } }));
    await assertFails(updateDoc(doc(db, 'users', 'demo'), { role: 'support', roleId: null, mods }));
    await assertFails(updateDoc(doc(db, 'users', 'demo'), { role: 'support', roleId: 'NOPE', mods }));
  });
  it('an Admin can hand out a custom role whose base they manage', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'roles', 'R1'), role); });
    await assertSucceeds(updateDoc(doc(as('admin'), 'users', 'demo'), { role: 'support', roleId: 'R1', mods }));
  });
  it('nobody can raise their own levels', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => { await setDoc(doc(ctx.firestore(), 'roles', 'R1'), role); });
    await assertFails(updateDoc(doc(as('support'), 'users', 'support'), { roleId: 'R1', mods }));
    await assertFails(updateDoc(doc(as('admin'), 'users', 'admin'), { mods: { ...mods, team: 3 } }));
  });
  it('changing a role and everyone who has it in one write works', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'roles', 'R1'), role);
      await updateDoc(doc(ctx.firestore(), 'users', 'sales'), { role: 'support', roleId: 'R1', mods });
    });
    const db = as('owner');
    const next = { ...mods, billing: 3 };
    const b = writeBatch(db);
    b.set(doc(db, 'roles', 'R1'), { name: 'Support lead', base: 'viewer', mods: next, updatedAt: 2 }, { merge: true });
    b.update(doc(db, 'users', 'sales'), { role: 'viewer', roleId: 'R1', mods: next });
    await assertSucceeds(b.commit());
  });
  it('the Owner keeps editing their own name without a custom role', async () => {
    await assertSucceeds(updateDoc(doc(as('owner'), 'users', 'owner'), { name: 'Rushi' }));
    await assertFails(updateDoc(doc(as('owner'), 'users', 'owner'), { roleId: 'R1', mods }));
  });
});
