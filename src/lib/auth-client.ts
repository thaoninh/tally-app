'use client';

import { passkeyClient } from '@better-auth/passkey/client';
import { createAuthClient } from 'better-auth/react';

/** The browser side of sign-in, including Face ID / fingerprint (passkeys). */
export const authClient = createAuthClient({ plugins: [passkeyClient()] });

/** Whether this browser can use Face ID, Touch ID, Windows Hello or a fingerprint reader. */
export async function deviceCanUsePasskeys(): Promise<boolean> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential) return false;
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/** A friendly name for the passkey list, like "iPhone" or "Mac". */
export function deviceLabel(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android phone';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows PC';
  return 'This device';
}
