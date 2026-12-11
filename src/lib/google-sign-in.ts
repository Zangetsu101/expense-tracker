import Constants from 'expo-constants';
import { DriveError, type GoogleAccount } from '@/lib/drive-backups';

const driveScope = 'https://www.googleapis.com/auth/drive.file';
const noCredentialMessage = 'Google sign-in has no saved account for Expense Tracker.';
/** Google Play services reports CommonStatusCodes.NETWORK_ERROR when the phone is offline. */
const playServicesNetworkError = '7';

const expoGoMessage =
  'Expo Go does not include Google sign-in. Use a development or release build for Drive backups.';

type GoogleSignInModule = typeof import('@react-native-google-signin/google-signin');
let googleSignIn: Promise<GoogleSignInModule> | undefined;
/**
 * Expo Go has no RNGoogleSignin native module, and the library looks for it when it loads.
 * Thus this module loads the library only when a Drive operation starts.
 * The background task starts JavaScript without the UI, so each entry point configures.
 */
function googleModule() {
  if (Constants.executionEnvironment === 'storeClient')
    return Promise.reject(new DriveError('other', expoGoMessage));
  googleSignIn ??= import('@react-native-google-signin/google-signin').then((module) => {
    module.GoogleSignin.configure({ scopes: [driveScope] });
    return module;
  });
  return googleSignIn;
}
async function google() {
  return (await googleModule()).GoogleSignin;
}

function codeOf(error: unknown) {
  return typeof error === 'object' && error && 'code' in error ? String(error.code) : '';
}
function signInFailure(error: unknown): DriveError {
  const message = error instanceof Error ? error.message : String(error);
  if (codeOf(error) === playServicesNetworkError || /network/i.test(message))
    return new DriveError('network', message);
  return new DriveError('auth', message);
}

/** Opens the Google account chooser. Returns null when the user cancels. */
export async function signIn(): Promise<GoogleAccount | null> {
  const { GoogleSignin, statusCodes } = await googleModule();
  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  // Sign out first so that the account chooser always opens. The Drive grant stays.
  await GoogleSignin.signOut();
  try {
    const result = await GoogleSignin.signIn();
    if (result.type === 'cancelled') return null;
    if (!result.data.scopes.includes(driveScope))
      throw new Error('Allow Expense Tracker to use Google Drive to turn on backups.');
    return { email: result.data.user.email, photoUrl: result.data.user.photo };
  } catch (error) {
    if (codeOf(error) === statusCodes.SIGN_IN_CANCELLED) return null;
    throw error;
  }
}

export async function signOut() {
  await (await google()).signOut();
}

/** Returns an OAuth access token with the Drive scope, without UI. */
export async function accessToken() {
  const client = await google();
  try {
    const silent = await client.signInSilently();
    if (silent.type === 'noSavedCredentialFound') throw new DriveError('auth', noCredentialMessage);
    if (!silent.data.scopes.includes(driveScope))
      throw new DriveError('auth', 'Allow Expense Tracker to use Google Drive, then reconnect.');
    return (await client.getTokens()).accessToken;
  } catch (error) {
    throw error instanceof DriveError ? error : signInFailure(error);
  }
}

/** Forgets a token that Drive refused, so that the next call gets a new one. */
export async function invalidateToken(token: string) {
  await (await google()).clearCachedAccessToken(token);
}
