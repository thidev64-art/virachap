import { hash, verify } from '@node-rs/argon2';

// Argon2id (algorithm 2 = Argon2id in @node-rs/argon2). OWASP baseline: m=19MiB, t=2, p=1.
const PROD_OPTS = { algorithm: 2, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;
// Tests: much cheaper parameters (still argon2id) to keep the suite fast.
const TEST_OPTS = { algorithm: 2, memoryCost: 1024, timeCost: 1, parallelism: 1 } as const;

const opts = () => (process.env.NODE_ENV === 'test' ? TEST_OPTS : PROD_OPTS);

export const hashSecret = (plain: string) => hash(plain, opts());

export async function verifySecret(hashed: string, plain: string): Promise<boolean> {
  try {
    return await verify(hashed, plain);
  } catch {
    return false;
  }
}
