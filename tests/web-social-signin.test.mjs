import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../auth.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));

function element(properties) {
  const listeners = new Map();
  return {
    hidden: false,
    listeners,
    addEventListener(type, listener) { listeners.set(type, listener); },
    focus() {},
    querySelectorAll() { return []; },
    showModal() { this.open = true; },
    close() { this.open = false; },
    ...properties,
  };
}

async function setup({ href = 'https://bestpad.app/', providers = {}, oauthError = null, session = null, authEvent = null } = {}) {
  const apple = element({ hidden: true, dataset: { provider: 'apple' } });
  const google = element({ hidden: true, dataset: { provider: 'google' } });
  const oauthCalls = [];
  const changes = [];
  const elements = {
    'auth-form': element({ querySelectorAll: () => [apple, google] }),
    'social-sign-in': element({ hidden: true, querySelectorAll: () => [apple, google] }),
  };
  const get = id => elements[id] ??= element();
  vm.runInNewContext(source, {
    document: { getElementById: get },
    window: {
      location: { href, search: new URL(href).search },
      history: { replaceState: (_state, _title, url) => changes.push(String(url)) },
      addEventListener() {},
      supabase: { createClient: () => ({
        auth: {
          onAuthStateChange(callback) { if (authEvent) callback(authEvent, session); },
          getSession: async () => ({ data: { session }, error: null }),
          signInWithOAuth: async args => {
            oauthCalls.push(JSON.parse(JSON.stringify(args)));
            return oauthError ? { error: oauthError } : { data: { url: 'https://oauth.example/' } };
          },
        },
      }) },
    },
    fetch: async url => {
      assert.match(url, /\/auth\/v1\/settings$/);
      return { ok: true, json: async () => ({ external: providers }) };
    },
    requestAnimationFrame: callback => callback(),
    URL,
    URLSearchParams,
  });
  await settle();
  return { apple, google, oauthCalls, changes, get };
}

test('login buttons do not submit the email form', () => {
  for (const provider of ['google', 'apple']) {
    assert.match(html, new RegExp('<button[^>]+type="button"[^>]+data-provider="' + provider + '"[^>]+hidden'));
  }
});

test('each enabled provider uses the fixed BestPad callback', async () => {
  for (const provider of ['google', 'apple']) {
    const opposite = provider === 'google' ? 'apple' : 'google';
    const app = await setup({ providers: { [provider]: true } });
    assert.equal(app.get('social-sign-in').hidden, false);
    assert.equal(app[provider].hidden, false);
    assert.equal(app[opposite].hidden, true);
    await app[opposite].listeners.get('click')();
    await app[provider].listeners.get('click')();
    assert.deepEqual(app.oauthCalls, [{ provider, options: { redirectTo: 'https://bestpad.app/' } }]);
  }
});

test('missing or disabled providers leave email sign-in available', async () => {
  const app = await setup({ providers: { google: false } });
  assert.equal(app.get('social-sign-in').hidden, true);
  assert.equal(app.get('auth-form').hidden, false);
  assert.equal(app.apple.hidden, true);
  assert.equal(app.google.hidden, true);
});

test('provider launch failures are surfaced and controls unlocked', async () => {
  const app = await setup({ providers: { apple: true }, oauthError: new Error('secret failure details') });
  await app.apple.listeners.get('click')();
  assert.match(app.get('auth-status').textContent, /Could not open Apple sign-in/);
  assert.equal(app.apple.disabled, false);
});

test('provider denial opens login, removes only error fields and does not display raw messages', async () => {
  const app = await setup({ href: 'https://bestpad.app/?keep=1#error=access_denied&error_description=untrusted' });
  assert.equal(app.get('login-dialog').open, true);
  assert.match(app.get('auth-status').textContent, /Sign-in was canceled/);
  assert.deepEqual(app.changes, ['https://bestpad.app/?keep=1']);
});

test('sessions and password recovery still hide sign-in buttons', async () => {
  const user = { email: 'reader@example.com' };
  const signedIn = await setup({ session: { user }, providers: { google: true } });
  assert.equal(signedIn.get('auth-form').hidden, true);
  const recovering = await setup({ session: { user }, authEvent: 'PASSWORD_RECOVERY', providers: { apple: true } });
  assert.equal(recovering.get('auth-form').hidden, true);
  assert.equal(recovering.get('password-recovery-form').hidden, false);
  assert.equal(recovering.get('login-dialog').open, true);
});
