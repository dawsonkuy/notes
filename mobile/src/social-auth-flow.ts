export const IOS_OAUTH_REDIRECT = 'bestpad://auth/callback';

export function googleAuthorizeUrl(projectUrl: string, s256Challenge: string) {
  const url = new URL(projectUrl.replace(/\/$/, '') + '/auth/v1/authorize');
  if (url.protocol !== 'https:' || !/^[A-Za-z0-9_-]{43}$/.test(s256Challenge)) {
    throw new Error('Invalid OAuth configuration');
  }
  url.searchParams.set('provider', 'google');
  url.searchParams.set('redirect_to', IOS_OAUTH_REDIRECT);
  url.searchParams.set('code_challenge', s256Challenge);
  url.searchParams.set('code_challenge_method', 's256');
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

export function readOAuthCode(callback: string): string | null {
  const url = new URL(callback);
  const expected = new URL(IOS_OAUTH_REDIRECT);
  if (url.protocol !== expected.protocol || url.host !== expected.host || url.pathname !== expected.pathname ||
      url.username || url.password || url.hash) throw new Error('Unexpected OAuth redirect');
  if (url.searchParams.get('error') === 'access_denied') return null;
  if (url.searchParams.has('error') || url.searchParams.has('error_code') ||
      url.searchParams.getAll('code').length !== 1 || !url.searchParams.get('code')) {
    throw new Error('OAuth did not return a valid sign-in code');
  }
  return url.searchParams.get('code');
}
