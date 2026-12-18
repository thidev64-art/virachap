import { describe, expect, it } from 'vitest';
import type { Transfer, WalletTx } from '../api/types';
import { mergeActivity } from './activity';

const t = (id: string, at: string, type: Transfer['type'] = 'P2P') => ({ id, createdAt: at, type }) as Transfer;
const w = (id: string, at: string) => ({ id, createdAt: at }) as WalletTx;

describe('fil d’activité fusionné', () => {
  it('trie transferts et opérations du solde du plus récent au plus ancien', () => {
    const r = mergeActivity([t('a', '2026-12-18T10:00:00Z'), t('c', '2026-12-18T08:00:00Z')], [w('b', '2026-12-18T09:00:00Z')]);
    expect(r.map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });
  it('n’affiche les recharges et retraits qu’une fois (côté solde)', () => {
    const r = mergeActivity([t('r', '2026-12-18T10:00:00Z', 'RECHARGE'), t('p', '2026-12-18T09:00:00Z')], [w('wr', '2026-12-18T10:00:00Z')]);
    expect(r.map((x) => x.id)).toEqual(['wr', 'p']);
  });
  it('sans portefeuille, le fil reste celui du pont', () => {
    const r = mergeActivity([t('r', '2026-12-18T10:00:00Z', 'RECHARGE')], null);
    expect(r.map((x) => x.id)).toEqual(['r']);
  });
});
