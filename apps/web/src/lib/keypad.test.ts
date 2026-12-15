import { describe, expect, it } from 'vitest';
import { applyAmountKey, applyPinKey, keyFromKeyboard, type KeypadKey } from './keypad';

function typeKeys(keys: KeypadKey[], opts = {}) {
  return keys.reduce((v, k) => applyAmountKey(v, k, opts).value, '');
}

describe('applyAmountKey', () => {
  it('saisit des chiffres', () => {
    expect(typeKeys(['1', '2', '5'])).toBe('125');
  });
  it('refuse les zéros initiaux', () => {
    expect(applyAmountKey('', '0')).toEqual({ value: '', accepted: false });
    expect(applyAmountKey('', '000')).toEqual({ value: '', accepted: false });
    expect(typeKeys(['0', '5', '0'])).toBe('50');
  });
  it('ajoute 000', () => {
    expect(typeKeys(['5', '000'])).toBe('5000');
  });
  it('efface', () => {
    expect(applyAmountKey('1250', 'back')).toEqual({ value: '125', accepted: true });
    expect(applyAmountKey('', 'back').accepted).toBe(false);
    expect(applyAmountKey('1250', 'clear').value).toBe('');
  });
  it('respecte le plafond', () => {
    const r = applyAmountKey('50000', '1', { max: 500000 });
    expect(r).toEqual({ value: '50000', accepted: false });
    expect(applyAmountKey('50000', '0', { max: 500000 }).value).toBe('500000');
    expect(applyAmountKey('500', '000', { max: 100000 }).accepted).toBe(false);
  });
  it('respecte le nombre de chiffres', () => {
    expect(applyAmountKey('1234', '5', { maxDigits: 4 }).accepted).toBe(false);
  });
});

describe('applyPinKey', () => {
  it('limite à 4 chiffres', () => {
    let v = '';
    for (const k of ['1', '2', '3', '4', '5'] as KeypadKey[]) v = applyPinKey(v, k).value;
    expect(v).toBe('1234');
  });
  it('accepte le 0 en premier et ignore 000', () => {
    expect(applyPinKey('', '0').value).toBe('0');
    expect(applyPinKey('1', '000').accepted).toBe(false);
  });
  it('efface', () => {
    expect(applyPinKey('12', 'back').value).toBe('1');
  });
});

describe('keyFromKeyboard', () => {
  it('mappe les touches physiques', () => {
    expect(keyFromKeyboard({ key: '7' })).toBe('7');
    expect(keyFromKeyboard({ key: 'Backspace' })).toBe('back');
    expect(keyFromKeyboard({ key: 'a' })).toBeNull();
  });
});
