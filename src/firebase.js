import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  setPersistence,
  browserLocalPersistence,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  onAuthStateChanged,
} from 'firebase/auth';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY?.trim() || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim() || '',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim() || '',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim() || '',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID?.trim() || '',
  ...(import.meta.env.VITE_FIREBASE_MEASUREMENT_ID?.trim()
    ? { measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID.trim() }
    : {}),
};

function isConfiguredValue(val) {
  return Boolean(val) && !val.startsWith('your-');
}

export const isFirebaseConfigured =
  isConfiguredValue(firebaseConfig.apiKey) &&
  isConfiguredValue(firebaseConfig.authDomain) &&
  isConfiguredValue(firebaseConfig.projectId) &&
  isConfiguredValue(firebaseConfig.appId);

let app = null;
let auth = null;
let googleProvider = null;

if (isFirebaseConfigured) {
  app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  auth = getAuth(app);
  googleProvider = new GoogleAuthProvider();
  googleProvider.setCustomParameters({ prompt: 'select_account' });

  // Persist signed-in account across browser reloads and restarts
  setPersistence(auth, browserLocalPersistence).catch(() => {
    // Fallback to Firebase default persistence if browser blocks local storage
  });
}

export { app, auth, googleProvider };

function requireAuth() {
  if (!auth) {
    const err = new Error('Firebase is not configured yet. Add your VITE_FIREBASE_* keys to .env.');
    err.code = 'auth/not-configured';
    throw err;
  }
  return auth;
}

export function formatAuthError(error) {
  const code = error?.code || '';
  switch (code) {
    case 'auth/not-configured':
      return 'Add your Firebase web config to .env and rebuild to enable sign-in.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters.';
    case 'auth/popup-closed-by-user':
      return 'Sign-in popup was closed.';
    case 'auth/popup-blocked':
      return 'Popup was blocked by the browser. Please allow popups and try again.';
    case 'auth/network-request-failed':
      return 'Network error — check your internet connection.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is disabled in your Firebase Console.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    default:
      return error?.message || 'Sign-in failed. Please try again.';
  }
}

export async function signInWithEmail(email, password) {
  const instance = requireAuth();
  return signInWithEmailAndPassword(instance, email.trim(), password);
}

export async function signUpWithEmail(email, password) {
  const instance = requireAuth();
  return createUserWithEmailAndPassword(instance, email.trim(), password);
}

export async function signInWithGoogle() {
  const instance = requireAuth();
  return signInWithPopup(instance, googleProvider);
}

export async function resetPassword(email) {
  const instance = requireAuth();
  return sendPasswordResetEmail(instance, email.trim());
}

export async function signOutUser() {
  if (!auth) return;
  return signOut(auth);
}

export function subscribeToAuthChanges(callback) {
  if (!auth) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(auth, callback);
}
