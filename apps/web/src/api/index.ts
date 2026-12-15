import { createHttpApi } from './http';
import { createMockApi } from './mock';
import type { ApiClient } from './types';

export * from './types';

const url = (import.meta.env.VITE_API_URL as string | undefined)?.trim();
const forceMock = import.meta.env.VITE_USE_MOCK === 'true';

export const USE_MOCK = forceMock || !url;

export const api: ApiClient = USE_MOCK ? createMockApi() : createHttpApi(url!);

export function errorMessage(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e && typeof (e as Error).message === 'string') return (e as Error).message;
  return 'Une erreur est survenue.';
}
