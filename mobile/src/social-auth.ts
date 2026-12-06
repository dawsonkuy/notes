import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import * as WebBrowser from 'expo-web-browser';
import { googleAuthorizeUrl, IOS_OAUTH_REDIRECT, readOAuthCode } from './social-auth-flow';
import { supabase, supabasePublishableKey, supabaseUrl } from './supabase';

async function randomSecret(): Promise<string> {
  const bytes = await Crypto.getRandomBytesAsync(32);
  return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
}

export function isAppleCancellation(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'ERR_REQUEST_CANCELED');
}

export async function signInWithApple(): Promise<boolean> {
  const nonce = await randomSecret();
  const challenge = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, nonce);
  const credential = await AppleAuthentication.signInAsync({
    requestedScopes: [AppleAuthentication.AppleAuthenticationScope.EMAIL],
    nonce: challenge,
  });
  if (!credential.identityToken) throw new Error('Apple did not return a sign-in token');
  const { data, error } = await supabase.auth.signInWithIdToken({
    provider: 'apple', token: credential.identityToken, nonce,
  });
  if (error || !data.session) throw new Error('Apple sign-in did not complete');
  return true;
}

export async function signInWithGoogle(): Promise<boolean> {
  // Keep the S256 verifier in this native auth session only. Do not change the
  // main client's auth flow: password-reset links still finish on bestpad.app.
  const verifier = await randomSecret();
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, { encoding: Crypto.CryptoEncoding.BASE64 });
  const challenge = digest.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const result = await WebBrowser.openAuthSessionAsync(googleAuthorizeUrl(supabaseUrl, challenge), IOS_OAUTH_REDIRECT);
  if (result.type !== 'success') return false;
  const code = readOAuthCode(result.url);
  if (!code) return false;
  const tokenResponse = await fetch(supabaseUrl.replace(/\/$/, '') + '/auth/v1/token?grant_type=pkce', {
    method: 'POST',
    headers: { apikey: supabasePublishableKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ auth_code: code, code_verifier: verifier }),
  });
  if (!tokenResponse.ok) throw new Error('Google sign-in did not complete');
  const tokens: { access_token?: unknown; refresh_token?: unknown } = await tokenResponse.json();
  if (typeof tokens.access_token !== 'string' || typeof tokens.refresh_token !== 'string') {
    throw new Error('No sign-in session was returned');
  }
  const { data, error } = await supabase.auth.setSession({ access_token: tokens.access_token, refresh_token: tokens.refresh_token });
  if (error || !data.session) throw new Error('Google sign-in did not complete');
  return true;
}
