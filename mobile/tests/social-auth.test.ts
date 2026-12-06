import assert from 'node:assert/strict';
import { test } from 'node:test';
import { googleAuthorizeUrl, IOS_OAUTH_REDIRECT, readOAuthCode } from '../src/social-auth-flow';

test('Google requests S256 PKCE and the exact native callback', () => {
  const challenge = 'A'.repeat(43);
  const url = new URL(googleAuthorizeUrl('https://example.supabase.co/', challenge));
  assert.equal(url.pathname, '/auth/v1/authorize');
  assert.equal(url.searchParams.get('provider'), 'google');
  assert.equal(url.searchParams.get('redirect_to'), IOS_OAUTH_REDIRECT);
  assert.equal(url.searchParams.get('code_challenge'), challenge);
  assert.equal(url.searchParams.get('code_challenge_method'), 's256');
  assert.equal(url.searchParams.get('prompt'), 'select_account');
  assert.throws(() => googleAuthorizeUrl('http://example.supabase.co', challenge));
  assert.throws(() => googleAuthorizeUrl('https://example.supabase.co', 'unsafe'));
});

test('only the exact app callback may deliver a single code and cancellation is harmless', () => {
  assert.equal(readOAuthCode(IOS_OAUTH_REDIRECT + '?code=good-code'), 'good-code');
  assert.equal(readOAuthCode(IOS_OAUTH_REDIRECT + '?error=access_denied'), null);
  for (const url of [
    'bestpad://wrong/callback?code=good-code',
    'bestpad://auth/callback/extra?code=good-code',
    'https://bestpad.app/auth/callback?code=good-code',
    IOS_OAUTH_REDIRECT + '?code=one&code=two',
    IOS_OAUTH_REDIRECT + '#access_token=unexpected',
    IOS_OAUTH_REDIRECT + '?error=server_error&code=unexpected',
  ]) assert.throws(() => readOAuthCode(url));
});
