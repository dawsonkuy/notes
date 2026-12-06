import React, { useEffect, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import * as AppleAuthentication from 'expo-apple-authentication';
import { useBestpad } from '../context';
import { supabase } from '../supabase';
import { isAppleCancellation, signInWithApple, signInWithGoogle } from '../social-auth';
import { Button, IconButton, ui } from '../components/ui';
export default function Login() {
  const { colors } = useBestpad(); const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [busy, setBusy] = useState(false);
  const [appleAvailable, setAppleAvailable] = useState(false);
  const inFlight = useRef(false);
  const closeLogin = () => { if (router.canGoBack()) router.back(); else router.replace('/'); };
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    let active = true;
    void AppleAuthentication.isAvailableAsync().then(value => { if (active) setAppleAvailable(value); }).catch(() => {});
    return () => { active = false; };
  }, []);
  const begin = () => {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    return true;
  };
  const finish = () => { inFlight.current = false; setBusy(false); };
  async function social(provider: 'apple' | 'google') {
    if (!begin()) return;
    try {
      const signedIn = provider === 'apple' ? await signInWithApple() : await signInWithGoogle();
      if (signedIn) { setPassword(''); closeLogin(); }
    } catch (error) {
      if (provider !== 'apple' || !isAppleCancellation(error)) {
        Alert.alert(`Could not sign in with ${provider === 'apple' ? 'Apple' : 'Google'}`, 'Please try again, or sign in with email instead.');
      }
    } finally { finish(); }
  }
  async function authenticate(signUp: boolean) {
    if (!email.trim() || !password || (signUp && password.length < 8)) { Alert.alert('Check your details', signUp ? 'Enter your email and a password with at least 8 characters.' : 'Enter your email and password.'); return; }
    if (!begin()) return;
    try {
      const credentials = { email: email.trim(), password };
      const { data, error } = signUp ? await supabase.auth.signUp({ ...credentials, options: { emailRedirectTo: 'https://bestpad.app/' } }) : await supabase.auth.signInWithPassword(credentials);
      if (error) throw error;
      setPassword('');
      if (!data.session) Alert.alert('Confirm your email', 'Open the confirmation email, then return here to sign in.');
      else closeLogin();
    } catch (error) { Alert.alert('Could not sign in', error instanceof Error ? error.message : 'Please try again.'); }
    finally { finish(); }
  }
  async function requestPasswordReset() {
    const address = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      Alert.alert('Email needed', 'Enter your account email above to request a reset link.');
      return;
    }
    if (!begin()) return;
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(address, {
        redirectTo: 'https://bestpad.app/',
      });
      if (error) throw error;
      Alert.alert('Check your email', 'If the address has a Bestpad account, a reset link will arrive. Open it in your browser, set a new password, then sign in here.');
    } catch (error) {
      Alert.alert('Reset failed', error instanceof Error ? error.message : 'Please try again.');
    } finally { finish(); }
  }
  return <SafeAreaView style={[ui.container, { backgroundColor: colors.primary }]}><KeyboardAvoidingView style={ui.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[ui.content, { gap: 20 }]}><View style={[ui.row, { justifyContent: 'space-between' }]}><Text style={[ui.title, { color: colors.font }]}>Login</Text><IconButton label="Close login" name="close" disabled={busy} onPress={closeLogin} /></View><TextInput accessibilityLabel="Email" placeholder="Email" placeholderTextColor={colors.muted} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" textContentType="emailAddress" value={email} onChangeText={setEmail} style={[ui.input, { color: colors.font, borderColor: colors.border, backgroundColor: colors.secondary }]} /><TextInput accessibilityLabel="Password" placeholder="Password" placeholderTextColor={colors.muted} secureTextEntry autoCapitalize="none" autoComplete="current-password" textContentType="password" value={password} onChangeText={setPassword} style={[ui.input, { color: colors.font, borderColor: colors.border, backgroundColor: colors.secondary }]} /><Button label={busy ? 'Please wait…' : 'Sign in'} primary disabled={busy} onPress={() => { void authenticate(false); }} /><Button label="Create account" disabled={busy} onPress={() => { void authenticate(true); }} /><Button label="Forgot password?" disabled={busy} onPress={() => { void requestPasswordReset(); }} />
    {Platform.OS === 'ios' && <View style={{ gap: 10 }}>
      <View style={ui.row}><View style={{ flex: 1, height: 1, backgroundColor: colors.border }} /><Text style={{ color: colors.muted, fontSize: 13 }}>or</Text><View style={{ flex: 1, height: 1, backgroundColor: colors.border }} /></View>
      <Button label="Continue with Google" icon="logo-google" disabled={busy} onPress={() => { void social('google'); }} />
      {appleAvailable && <View pointerEvents={busy ? 'none' : 'auto'} accessibilityElementsHidden={busy} style={{ opacity: busy ? .4 : 1 }}>
        <AppleAuthentication.AppleAuthenticationButton buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE} buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK} cornerRadius={13} style={{ width: '100%', height: 46 }} onPress={() => { void social('apple'); }} />
      </View>}
    </View>}
  </ScrollView></KeyboardAvoidingView></SafeAreaView>;
}
