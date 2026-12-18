import { describe, expect, it } from 'vitest';
import { forgotPasswordHelp, isInAppBrowser, loginHeading, primaryLogin } from './login';

describe('isInAppBrowser', () => {
  it('spots apps that open links inside themselves', () => {
    expect(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0.0')).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/450.0]')).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0 Mobile Safari/537.36')).toBe(true);
    expect(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/300.0 Mobile/15E148 Safari/604.1')).toBe(true);
  });

  it('leaves real browsers alone', () => {
    expect(isInAppBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')).toBe(false);
    expect(isInAppBrowser('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36')).toBe(false);
    expect(isInAppBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36')).toBe(false);
  });
});

describe('primaryLogin', () => {
  const all = { passkey: true, passkeyHere: true, google: true, password: true };
  it('makes exactly one method primary', () => {
    expect(primaryLogin(all, 'in')).toBe('passkey');
    expect(primaryLogin({ ...all, passkey: false }, 'in')).toBe('google');
    expect(primaryLogin({ passkey: false, google: false, password: true }, 'in')).toBe('password');
    expect(primaryLogin({ passkey: false, google: false, password: false }, 'in')).toBeNull();
  });

  it('leads with Face ID / fingerprint only once it has worked or been set up on this device', () => {
    expect(primaryLogin({ ...all, passkeyHere: false }, 'in')).toBe('google');
    expect(primaryLogin({ passkey: true, google: false, password: true }, 'in')).toBe('password');
    expect(primaryLogin({ passkey: true, google: false, password: false }, 'in')).toBe('passkey');
  });

  it('leads with the form when creating an account', () => {
    expect(primaryLogin(all, 'up')).toBe('password');
  });
});

describe('loginHeading', () => {
  it('names what the form does in each mode', () => {
    expect(loginHeading('in').title).toBe('Sign in');
    expect(loginHeading('up').title).toBe('Create your account');
    expect(loginHeading('up').subtitle).toMatch(/household list/);
  });
});

describe('forgotPasswordHelp', () => {
  it('offers only the ways in that exist, and never promises a reset email', () => {
    expect(forgotPasswordHelp('Tally', { passkey: false, google: true })).toBe(
      'Forgot your password? Tally can’t email a reset link. Use “Continue with Google” instead, or ask whoever set up Tally for help.',
    );
    expect(forgotPasswordHelp('Tally', { passkey: true, google: true })).toMatch(/Google” or Face ID or fingerprint instead/);
    expect(forgotPasswordHelp('Home Money', { passkey: false, google: false })).toBe(
      'Forgot your password? Home Money can’t email a reset link. Ask whoever set up Home Money for help.',
    );
  });
});
