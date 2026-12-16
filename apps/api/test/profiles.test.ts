import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auth, json, key, login, makeApp, PIN, postTransfer, type TestApp } from './helpers.js';

// Plus petit JPEG valide (1×1) : signature FF D8 vérifiée par l'API.
const JPEG =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

let t: TestApp;
let alice: string;
let bob: string;

beforeAll(async () => {
  t = await makeApp();
  alice = (await login(t.app, '+22890111001')).token; // T-Money
  bob = (await login(t.app, '+22896111002')).token; // Flooz
});
afterAll(() => t.close());

const req = (method: string, url: string, token: string, payload?: unknown) =>
  t.app.inject({ method: method as 'GET', url, headers: auth(token), ...(payload !== undefined ? { payload: payload as object } : {}) });

describe('pseudo et profil', () => {
  it('refuse un pseudo invalide ou réservé', async () => {
    expect(json(await req('PATCH', '/v1/me', alice, { username: 'ab' })).error.code).toBe('USERNAME_INVALID');
    expect(json(await req('PATCH', '/v1/me', alice, { username: '1abc' })).error.code).toBe('USERNAME_INVALID');
    expect(json(await req('PATCH', '/v1/me', alice, { username: 'admin' })).error.code).toBe('USERNAME_INVALID');
  });

  it('enregistre pseudo (normalisé) et nom, visibles dans /me', async () => {
    const r = await req('PATCH', '/v1/me', alice, { username: '@Alice.K', displayName: 'Alice K.' });
    expect(r.statusCode).toBe(200);
    const me = json(await req('GET', '/v1/me', alice));
    expect(me.username).toBe('alice.k');
    expect(me.displayName).toBe('Alice K.');
    expect(me.avatarUrl).toBeNull();
  });

  it('pseudo unique, et disponibilité', async () => {
    const r = await req('PATCH', '/v1/me', bob, { username: 'alice.k' });
    expect(r.statusCode).toBe(409);
    expect(json(await req('GET', '/v1/users/username-available?username=ALICE.K', bob)).available).toBe(false);
    expect(json(await req('GET', '/v1/users/username-available?username=bob_d', bob)).available).toBe(true);
    expect((await req('PATCH', '/v1/me', bob, { username: 'bob_d' })).statusCode).toBe(200);
  });

  it('photo de profil : envoi, lecture publique en cache, suppression', async () => {
    expect(json(await req('PUT', '/v1/me/avatar', alice, { image: 'data:image/png;base64,AAAA' })).error.code).toBe('AVATAR_INVALID');
    const r = await req('PUT', '/v1/me/avatar', alice, { image: JPEG });
    expect(r.statusCode).toBe(200);
    const url = json(r).avatarUrl as string;
    expect(url).toMatch(/^\/v1\/avatars\/[0-9a-f-]{36}\?v=\d+$/);
    const img = await t.app.inject({ method: 'GET', url });
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toBe('image/jpeg');
    expect(img.headers['cache-control']).toContain('immutable');
    expect((await req('DELETE', '/v1/me/avatar', alice)).statusCode).toBe(200);
    expect(json(await req('GET', '/v1/me', alice)).avatarUrl).toBeNull();
  });

  it('recherche par pseudo sans exposer les numéros', async () => {
    const r = await req('GET', '/v1/users/lookup?username=@bob_d', alice);
    expect(r.statusCode).toBe(200);
    const u = json(r);
    expect(u).toMatchObject({ username: 'bob_d', isMe: false, networks: ['FLOOZ'] });
    expect(JSON.stringify(u)).not.toContain('96111002');
    expect((await req('GET', '/v1/users/lookup?username=personne', alice)).statusCode).toBe(404);
  });
});

describe('envoi par pseudo', () => {
  it('le devis cible le numéro du destinataire, masqué pour l’expéditeur', async () => {
    const r = await req('POST', '/v1/quotes', alice, { amount: 5_000, from: 'TMONEY', to: 'FLOOZ', recipientUsername: 'bob_d' });
    expect(r.statusCode).toBe(201);
    const q = json(r);
    expect(q.recipientUser).toMatchObject({ username: 'bob_d' });
    expect(q.recipientMsisdn).not.toContain('96111002');
    expect(q.recipientMsisdn).toContain('10 02');

    const tr = await postTransfer(t.app, alice, { quoteId: q.quoteId, sourceMsisdn: '+22890111001', pin: PIN }, key());
    expect(tr.statusCode).toBe(201);
    expect(json(tr).recipientUser.username).toBe('bob_d');
    expect(JSON.stringify(json(tr))).not.toContain('96111002');

    // Le numéro réel est bien celui utilisé pour le paiement.
    const [row] = await t.ctx.db.query.transfers.findMany({ where: (x, { eq }) => eq(x.id, json(tr).id) });
    expect(row!.recipientMsisdn).toBe('+22896111002');

    const contacts = json(await req('GET', '/v1/contacts/recent', alice)).contacts;
    expect(contacts[0].user.username).toBe('bob_d');
    expect(JSON.stringify(contacts)).not.toContain('96111002');
  });

  it('refuse un réseau où le destinataire ne reçoit pas, et soi-même', async () => {
    const r = await req('POST', '/v1/quotes', bob, { amount: 5_000, from: 'FLOOZ', to: 'TMONEY', recipientUsername: 'bob_d' });
    expect(json(r).error.code).toBe('SELF_RECIPIENT');
    const r2 = await req('POST', '/v1/quotes', alice, { amount: 5_000, from: 'FLOOZ', to: 'TMONEY', recipientUsername: 'alice.k' });
    expect(json(r2).error.code).toBe('SELF_RECIPIENT');
    const r3 = await req('POST', '/v1/quotes', alice, { amount: 5_000, from: 'FLOOZ', to: 'TMONEY', recipientUsername: 'bob_d' });
    expect(json(r3).error.code).toBe('RECIPIENT_NO_WALLET');
  });

  it('exige un numéro ou un pseudo, pas les deux', async () => {
    const r = await req('POST', '/v1/quotes', alice, { amount: 5_000, from: 'TMONEY', to: 'FLOOZ' });
    expect(r.statusCode).toBe(400);
  });
});

describe('favoris', () => {
  it('ajoute un numéro (réseau détecté) et un pseudo, refuse les doublons', async () => {
    const a = await req('POST', '/v1/favorites', alice, { name: 'Maman', msisdn: '99 40 50 87' });
    expect(a.statusCode).toBe(201);
    expect(json(a)).toMatchObject({ name: 'Maman', msisdn: '+22899405087', network: 'FLOOZ', user: null });
    expect((await req('POST', '/v1/favorites', alice, { msisdn: '+22899405087' })).statusCode).toBe(409);

    const b = await req('POST', '/v1/favorites', alice, { username: 'bob_d' });
    expect(b.statusCode).toBe(201);
    expect(json(b)).toMatchObject({ name: '@bob_d', msisdn: null, user: { username: 'bob_d', networks: ['FLOOZ'] } });

    expect(json(await req('POST', '/v1/favorites', alice, { username: 'alice.k' })).error.code).toBe('SELF_FAVORITE');
    expect((await req('POST', '/v1/favorites', alice, { name: 'X' })).statusCode).toBe(400);
  });

  it('renomme, liste dans l’ordre, supprime ; isolés par utilisateur', async () => {
    const list = json(await req('GET', '/v1/favorites', alice)).favorites;
    expect(list.map((f: { name: string }) => f.name)).toEqual(['Maman', '@bob_d']);
    const id = list[1].id;
    expect(json(await req('PATCH', `/v1/favorites/${id}`, alice, { name: 'Bob' })).name).toBe('Bob');
    expect((await req('DELETE', `/v1/favorites/${id}`, bob)).statusCode).toBe(404);
    expect(json(await req('GET', '/v1/favorites', bob)).favorites).toEqual([]);
    expect((await req('DELETE', `/v1/favorites/${id}`, alice)).statusCode).toBe(200);
    expect(json(await req('GET', '/v1/favorites', alice)).favorites).toHaveLength(1);
  });
});
