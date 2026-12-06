(() => {
  const SUPABASE_URL = 'https://pskrlifkffcpggcarnon.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_ljaQZSpqqx6yFp_GdoaKuQ_gL_bujL6';
  const form = document.getElementById('auth-form');
  const status = document.getElementById('auth-status');
  const socialSignIn = document.getElementById('social-sign-in');
  const socialButtons = [...socialSignIn.querySelectorAll('button[data-provider]')];
  const providerNames = { apple: 'Apple', google: 'Google' };
  const authReturnUrl = 'https://bestpad.app/';
  const callbackUrl = new URL(window.location.href);
  const callbackHash = new URLSearchParams(callbackUrl.hash.slice(1));
  const callbackError = callbackUrl.searchParams.get('error') || callbackHash.get('error');
  const callbackErrorCode = callbackUrl.searchParams.get('error_code') || callbackHash.get('error_code');
  let callbackNotice;
  const sessionPanel = document.getElementById('account-session');
  const password = document.getElementById('auth-password');
  const recoveryForm = document.getElementById('password-recovery-form');
  const recoveryPassword = document.getElementById('recovery-password');
  const recoveryConfirm = document.getElementById('recovery-confirm');
  const forgotPassword = document.getElementById('forgot-password');
  const signedInForgotPassword = document.getElementById('signed-in-forgot-password');
  const deleteAccountButton = document.getElementById('delete-account');
  const deleteStatus = document.getElementById('delete-account-status');
  let recoveryMode = false;
  const controls = [...form.querySelectorAll('button'), ...recoveryForm.querySelectorAll('button'), document.getElementById('sign-out'), signedInForgotPassword, deleteAccountButton];
  const dialog = document.getElementById('login-dialog');
  const loginButton = document.getElementById('open-login');
  loginButton.addEventListener('click', () => {
    if (!dialog.open) dialog.showModal();
    if (!form.hidden) document.getElementById('auth-email').focus();
    else if (!recoveryForm.hidden) recoveryPassword.focus();
  });
  document.getElementById('close-login').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    const bounds = dialog.getBoundingClientRect();
    if (event.target === dialog && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) dialog.close();
  });
  let client;
  const message = text => { status.textContent = text; };
  const deletionMessage = text => { deleteStatus.textContent = text; };
  const busy = value => { controls.forEach(button => { button.disabled = value; }); };
  const renderSession = session => {
    loginButton.textContent = session ? 'Account' : 'Login';
    deleteAccountButton.hidden = !session;
    document.getElementById('delete-account-signed-out').hidden = Boolean(session);
    if (recoveryMode) return;
    recoveryForm.hidden = true;
    form.hidden = Boolean(session);
    sessionPanel.hidden = !session;
    document.getElementById('account-email').textContent = session?.user.email || '';
    if (session) {
      password.value = '';
      message('Signed in. Notes autosave to your account.');
    } else {
      message(callbackNotice || 'Sign in or create an account. Notes are saved in this browser.');
    }
  };
  const showRecovery = () => {
    recoveryMode = true;
    form.hidden = true;
    sessionPanel.hidden = true;
    recoveryForm.hidden = false;
    password.value = '';
    if (!dialog.open) dialog.showModal();
    message('Enter a new password to finish account recovery.');
    requestAnimationFrame(() => recoveryPassword.focus());
  };
  try {
    if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) throw new Error('Account setup is not complete yet.');
    if (!window.supabase) throw new Error('Unable to load sign-in. Check your connection and reload.');
    client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
    window.notesClient = client;
    client.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') showRecovery();
      else renderSession(session);
    });
    client.auth.getSession().then(({ data, error }) => {
      if (recoveryMode) return;
      if (callbackError && !data?.session && !callbackUrl.searchParams.has('password_reset')) {
        callbackNotice = callbackError === 'access_denied' && (!callbackErrorCode || callbackErrorCode === 'access_denied')
          ? 'Sign-in was canceled. You can try again or use your email.'
          : 'The sign-in link did not work. Try signing in again.';
        for (const key of ['error', 'error_code', 'error_description']) {
          callbackUrl.searchParams.delete(key);
          callbackHash.delete(key);
        }
        if (callbackHash.size !== new URLSearchParams(callbackUrl.hash.slice(1)).size) {
          callbackUrl.hash = callbackHash.toString();
        }
        window.history.replaceState(window.history.state, '', callbackUrl);
        renderSession(null);
        if (!dialog.open) dialog.showModal();
      }
      else if (error) { renderSession(null); message(error.message); }
      else {
        renderSession(data.session);
        if (new URLSearchParams(window.location.search).has('password_reset') && !data.session) {
          if (!dialog.open) dialog.showModal();
          message('If your reset link has expired, request a new one using Forgot password.');
        }
      }
    }).catch(() => { renderSession(null); message('Unable to restore your session. Please sign in again.'); });
  } catch (error) {
    message(error.message);
    return;
  }
  // Don't advertise providers until they're enabled in the BestPad Auth project.
  void fetch(SUPABASE_URL + '/auth/v1/settings', { headers: { apikey: SUPABASE_PUBLISHABLE_KEY } })
    .then(async response => {
      if (!response.ok) return;
      const { external } = await response.json();
      for (const button of socialButtons) button.hidden = external?.[button.dataset.provider] !== true;
      socialSignIn.hidden = socialButtons.every(button => button.hidden);
    }).catch(() => { /* Email sign-in remains available if settings can't be loaded. */ });

  for (const button of socialButtons) {
    button.addEventListener('click', async () => {
      if (button.hidden || form.hidden || recoveryMode) return;
      const { provider } = button.dataset;
      if (!Object.hasOwn(providerNames, provider)) return;
      const name = providerNames[provider];
      callbackNotice = undefined;
      busy(true);
      message('Opening ' + name + ' sign-in…');
      try {
        const { data, error } = await client.auth.signInWithOAuth({
          provider,
          options: { redirectTo: authReturnUrl },
        });
        if (error || !data.url) throw new Error('Provider sign-in unavailable.');
      } catch {
        message('Could not open ' + name + ' sign-in. Try again or use your email.');
        busy(false);
      }
    });
  }
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    busy(false);
    void client.auth.getSession().then(({ data }) => renderSession(data?.session)).catch(() => {});
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    callbackNotice = undefined;
    const signingUp = event.submitter?.id === 'sign-up';
    if (signingUp && password.value.length < 8) {
      message('Choose a password with at least 8 characters.');
      password.focus();
      return;
    }
    busy(true);
    message(signingUp ? 'Creating account…' : 'Signing in…');
    try {
      const credentials = { email: document.getElementById('auth-email').value.trim(), password: password.value };
      const { data, error } = signingUp
        ? await client.auth.signUp({ ...credentials, options: { emailRedirectTo: 'https://bestpad.app/' } })
        : await client.auth.signInWithPassword(credentials);
      if (error) throw error;
      password.value = '';
      if (signingUp && !data.session) message('Check your email to confirm your account, then return here to sign in.');
      else { renderSession(data.session); dialog.close(); }
    } catch (error) {
      message(error.message || 'Unable to sign in. Please try again.');
    } finally { busy(false); }
  });
  const requestPasswordReset = async email => {
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      message('Enter your account email address first.');
      if (!form.hidden) document.getElementById('auth-email').focus();
      return;
    }
    busy(true); message('Requesting reset email…');
    try {
      const { error } = await client.auth.resetPasswordForEmail(email, {
        redirectTo: 'https://bestpad.app/',
      });
      if (error) throw error;
      message('If the address has an account, a password reset email will arrive. Open the link to set a new password.');
    } catch (error) { message(error.message || 'Could not request a reset. Try again.'); }
    finally { busy(false); }
  };
  forgotPassword.addEventListener('click', () => { void requestPasswordReset(document.getElementById('auth-email').value.trim()); });
  signedInForgotPassword.addEventListener('click', () => { void requestPasswordReset(document.getElementById('account-email').textContent.trim()); });
  recoveryForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (!recoveryMode) return;
    if (recoveryPassword.value.length < 8 || recoveryPassword.value !== recoveryConfirm.value) {
      message('Use at least 8 characters, and make sure both passwords match.');
      return;
    }
    busy(true); message('Updating password…');
    try {
      const { error } = await client.auth.updateUser({ password: recoveryPassword.value });
      if (error) throw error;
      recoveryPassword.value = '';
      recoveryConfirm.value = '';
      recoveryMode = false;
      recoveryForm.hidden = true;
      const { data } = await client.auth.getSession();
      renderSession(data.session);
      window.history.replaceState({}, '', window.location.pathname);
      message('Password updated. Your account is ready.');
    } catch (error) { message(error.message || 'Unable to update password. Please request a new link.'); }
    finally { busy(false); }
  });
  document.getElementById('sign-out').addEventListener('click', async () => {
    if (window.bestpadHasUnsyncedChanges?.() && !confirm('Your latest notes have not finished syncing to the cloud. Stay signed in to retry, or choose OK to sign out anyway if you have a backup.')) return;
    busy(true);
    try {
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error) throw error;
      renderSession(null);
    } catch (error) { message(error.message || 'Unable to sign out. Please try again.'); }
    finally { busy(false); }
  });
  deleteAccountButton.addEventListener('click', async () => {
    if (!confirm('Permanently delete your Bestpad account and all cloud notes, including Trash? This cannot be undone. Guest notes and appearance settings in this browser are kept.')) return;
    busy(true); deletionMessage('Deleting account…');
    let deleted = false;
    try {
      const { data: sessionData, error: sessionError } = await client.auth.getSession();
      if (sessionError || !sessionData.session) throw new Error('Sign in before deleting your account.');
      const userId = sessionData.session.user.id;
      const { data, error } = await client.functions.invoke('delete-account', { body: { confirmation: 'DELETE' } });
      if (error || data?.deleted !== true) throw new Error('Could not delete your account. Check your connection and try again.');
      deleted = true;
      await window.forgetDeletedAccount(userId);
      await client.auth.signOut({ scope: 'local' });
      renderSession(null); deletionMessage('Your account and cloud notes have been permanently deleted.');
    } catch (error) {
      if (deleted) { await client.auth.signOut({ scope: 'local' }).catch(() => undefined); renderSession(null); deletionMessage('Account deleted. A local recovery copy could not be removed from this browser.'); }
      else deletionMessage(error.message || 'Account deletion failed. Please try again.');
    } finally { busy(false); }
  });
})();
