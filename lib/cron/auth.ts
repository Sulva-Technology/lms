import { timingSafeEqual } from 'node:crypto';

/** Constant-time check of `Authorization: Bearer <secret>`. */
export function cronAuthorized(header: string | null, secret: string) {
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header || '');
  return given.length === expected.length && timingSafeEqual(given, expected);
}
