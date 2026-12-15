import { z } from 'zod';
import { NETWORKS, normalizeMsisdn } from '../config/networks.js';
import { badRequest } from './errors.js';

export const msisdnSchema = z.string().max(32).transform((v, ctx) => {
  const n = normalizeMsisdn(v);
  if (!n) {
    ctx.addIssue({ code: 'custom', message: 'Numéro togolais invalide (+228 suivi de 8 chiffres)' });
    return z.NEVER;
  }
  return n;
});

export const networkSchema = z.enum(NETWORKS);
export const pinSchema = z.string().regex(/^\d{4}$/, 'Le PIN doit contenir 4 chiffres');
export const amountSchema = z.number().int().positive().max(100_000_000);

/** Parses with zod and throws a 400 VALIDATION_ERROR in the standard error format. */
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const fields = r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    throw badRequest('VALIDATION_ERROR', fields[0]?.message ?? 'Invalid request', fields);
  }
  return r.data;
}
