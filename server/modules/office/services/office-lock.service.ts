import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/**
 * Password locks for workspaces that several people reach through the same
 * OpenLeira login. The password is stored only as a salted scrypt hash; the
 * person who types it gets an unlock token the browser sends back on every
 * workspace request, until it expires or the server restarts.
 */

/** How long one unlock lasts before the workspace asks for its password again. */
const UNLOCK_LIFETIME_MS = 12 * 60 * 60 * 1000;
/** The shortest password a workspace can be locked with. */
export const MINIMUM_LOCK_PASSWORD_LENGTH = 4;

// Signs unlock tokens. Kept in memory only, so a server restart locks every workspace again.
const tokenSecret = randomBytes(32);

const sign = (officeId: string, expiresAt: number): string =>
  createHmac('sha256', tokenSecret).update(`${officeId}.${expiresAt}`).digest('base64url');

/** A salted scrypt hash of a workspace password, as stored in `offices.lock_hash`. Used by the office service. */
export function hashLockPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

/** Whether `password` matches a stored lock hash. Used by the office service to unlock a workspace. */
export function verifyLockPassword(password: string, storedHash: string): boolean {
  const [scheme, saltHex, hashHex] = storedHash.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) {
    return false;
  }
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return timingSafeEqual(actual, expected);
}

/** A token that unlocks one workspace until `expiresAt`. Used by the office service after a correct password. */
export function issueUnlockToken(officeId: string, now = Date.now()): { token: string; expiresAt: number } {
  const expiresAt = now + UNLOCK_LIFETIME_MS;
  return { token: `${officeId}.${expiresAt}.${sign(officeId, expiresAt)}`, expiresAt };
}

/**
 * Whether any of the tokens a request carried unlocks `officeId` right now.
 * Used by the office service to guard every request about a locked workspace.
 */
export function hasValidUnlockToken(officeId: string, tokens: string[], now = Date.now()): boolean {
  return tokens.some((token) => {
    const lastDot = token.lastIndexOf('.');
    const expiryDot = token.lastIndexOf('.', lastDot - 1);
    if (lastDot <= 0 || expiryDot <= 0) {
      return false;
    }
    const tokenOfficeId = token.slice(0, expiryDot);
    const expiresAt = Number(token.slice(expiryDot + 1, lastDot));
    if (tokenOfficeId !== officeId || !Number.isFinite(expiresAt) || expiresAt < now) {
      return false;
    }
    const expected = Buffer.from(sign(officeId, expiresAt));
    const actual = Buffer.from(token.slice(lastDot + 1));
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  });
}
