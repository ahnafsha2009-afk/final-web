import type { Auth, User, UserCredential } from 'firebase/auth';

const FB_HINT_KEY = 'ndobac_has_fb_auth';

const FB_REDIRECT_KEY = 'ndobac_fb_redirect';

interface FirebaseRuntime {
  auth: Auth;
  createUserWithEmailAndPassword: typeof import('firebase/auth').createUserWithEmailAndPassword;
  FacebookAuthProvider: typeof import('firebase/auth').FacebookAuthProvider;
  getRedirectResult: typeof import('firebase/auth').getRedirectResult;
  GoogleAuthProvider: typeof import('firebase/auth').GoogleAuthProvider;
  onAuthStateChanged: typeof import('firebase/auth').onAuthStateChanged;
  signInWithEmailAndPassword: typeof import('firebase/auth').signInWithEmailAndPassword;
  signInWithPopup: typeof import('firebase/auth').signInWithPopup;
  signInWithRedirect: typeof import('firebase/auth').signInWithRedirect;
  signOut: typeof import('firebase/auth').signOut;
  updateProfile: typeof import('firebase/auth').updateProfile;
}

let runtimePromise: Promise<FirebaseRuntime> | null = null;
let cachedRuntime: FirebaseRuntime | null = null;
let authListenerBound = false;
const authListeners = new Set<(user: User | null) => void>();

export function hasFirebaseSessionHint(): boolean {
  try {
    return (
      localStorage.getItem(FB_HINT_KEY) === '1' ||
      sessionStorage.getItem(FB_REDIRECT_KEY) === '1'
    );
  } catch {
    return false;
  }
}

function setFirebaseSessionHint(active: boolean): void {
  try {
    if (active) localStorage.setItem(FB_HINT_KEY, '1');
    else localStorage.removeItem(FB_HINT_KEY);
  } catch {
    /* ignore storage failures */
  }
}

function formatFirebaseAuthError(err: unknown): Error {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
  if (code === 'auth/unauthorized-domain') {
    return new Error(
      `Domain "${host}" is not authorized in Firebase Authentication -> Settings -> Authorized domains. Add "${host}" there and retry.`,
    );
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return new Error('Sign-in popup was closed before finishing. Please try again.');
  }
  if (code === 'auth/network-request-failed') {
    return new Error('Network error reaching Google sign-in. Check your connection and retry.');
  }
  if (err instanceof Error) return err;
  return new Error('Authentication failed.');
}

export async function detectExistingFirebaseDbSession(): Promise<boolean> {
  if (hasFirebaseSessionHint()) return true;
  try {
    if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
      const dbs = await indexedDB.databases();
      const exists = dbs.some((d) => d.name === 'firebaseLocalStorageDb');
      if (!exists) return false;
      return await new Promise<boolean>((resolve) => {
        try {
          const req = indexedDB.open('firebaseLocalStorageDb');
          req.onsuccess = () => {
            try {
              const db = req.result;
              if (!db.objectStoreNames.contains('firebaseLocalStorage')) {
                db.close();
                return resolve(false);
              }
              const tx = db.transaction('firebaseLocalStorage', 'readonly');
              const countReq = tx.objectStore('firebaseLocalStorage').count();
              countReq.onsuccess = () => {
                const hasAny = Number(countReq.result || 0) > 0;
                db.close();
                resolve(hasAny);
              };
              countReq.onerror = () => {
                db.close();
                resolve(false);
              };
            } catch {
              resolve(false);
            }
          };
          req.onerror = () => resolve(false);
        } catch {
          resolve(false);
        }
      });
    }
  } catch {
    /* fallback below if indexedDB.databases is unavailable */
  }
  return false;
}

export async function ensureFirebaseReady(): Promise<FirebaseRuntime> {
  if (cachedRuntime) return cachedRuntime;
  if (!runtimePromise) {
    runtimePromise = (async () => {
      const [{ initializeApp, getApps, getApp }, fbAuth, configMod] = await Promise.all([
        import('firebase/app'),
        import('firebase/auth'),
        import('../../firebase-applet-config.json'),
      ]);
      const baseCfg = configMod.default;
      const env = (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env || {};
      const firebaseConfig = {
        ...baseCfg,
        apiKey: (env['VITE_FIREBASE_API_KEY'] || baseCfg.apiKey || '').trim(),
        authDomain: (env['VITE_FIREBASE_AUTH_DOMAIN'] || baseCfg.authDomain || '').trim(),
        projectId: (env['VITE_FIREBASE_PROJECT_ID'] || baseCfg.projectId || '').trim(),
        storageBucket: (env['VITE_FIREBASE_STORAGE_BUCKET'] || baseCfg.storageBucket || '').trim(),
        messagingSenderId: (env['VITE_FIREBASE_MESSAGING_SENDER_ID'] || baseCfg.messagingSenderId || '').trim(),
        appId: (env['VITE_FIREBASE_APP_ID'] || baseCfg.appId || '').trim(),
      };
      const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
      const auth = fbAuth.getAuth(app);
      await fbAuth.setPersistence(auth, fbAuth.browserLocalPersistence).catch(() => {});

      try {
        if (sessionStorage.getItem(FB_REDIRECT_KEY) === '1') {
          sessionStorage.removeItem(FB_REDIRECT_KEY);
          const redirectCred = await fbAuth.getRedirectResult(auth).catch(() => null);
          if (redirectCred?.user) setFirebaseSessionHint(true);
        }
      } catch {
        /* ignore redirect storage errors */
      }

      if (!authListenerBound) {
        authListenerBound = true;
        fbAuth.onAuthStateChanged(auth, (user) => {
          setFirebaseSessionHint(Boolean(user));
          for (const cb of authListeners) {
            try {
              cb(user);
            } catch {
              /* ignore subscriber errors */
            }
          }
        });
      }

      const rt: FirebaseRuntime = {
        auth,
        createUserWithEmailAndPassword: fbAuth.createUserWithEmailAndPassword,
        FacebookAuthProvider: fbAuth.FacebookAuthProvider,
        getRedirectResult: fbAuth.getRedirectResult,
        GoogleAuthProvider: fbAuth.GoogleAuthProvider,
        onAuthStateChanged: fbAuth.onAuthStateChanged,
        signInWithEmailAndPassword: fbAuth.signInWithEmailAndPassword,
        signInWithPopup: fbAuth.signInWithPopup,
        signInWithRedirect: fbAuth.signInWithRedirect,
        signOut: fbAuth.signOut,
        updateProfile: fbAuth.updateProfile,
      };
      cachedRuntime = rt;
      return rt;
    })();
  }
  return runtimePromise;
}

export function subscribeFirebaseAuthState(cb: (user: User | null) => void): void {
  authListeners.add(cb);
  if (cachedRuntime) {
    void cachedRuntime.auth.authStateReady().then(() => cb(cachedRuntime!.auth.currentUser));
  }
}

export function getLoadedFirebaseUser(): User | null {
  return cachedRuntime?.auth.currentUser ?? null;
}

export async function signInWithGoogle(): Promise<UserCredential> {
  const rt = await ensureFirebaseReady();
  const provider = new rt.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const cred = await rt.signInWithPopup(rt.auth, provider);
    setFirebaseSessionHint(true);
    return cred;
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    if (code === 'auth/popup-blocked') {
      try {
        sessionStorage.setItem(FB_REDIRECT_KEY, '1');
      } catch {
        /* ignore */
      }
      await rt.signInWithRedirect(rt.auth, provider);
      throw new Error('Redirecting to Google Sign-In…');
    }
    throw formatFirebaseAuthError(err);
  }
}

export async function signInWithFacebook(): Promise<UserCredential> {
  const rt = await ensureFirebaseReady();
  const provider = new rt.FacebookAuthProvider();
  try {
    const cred = await rt.signInWithPopup(rt.auth, provider);
    setFirebaseSessionHint(true);
    return cred;
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    if (code === 'auth/popup-blocked') {
      try {
        sessionStorage.setItem(FB_REDIRECT_KEY, '1');
      } catch {
        /* ignore */
      }
      await rt.signInWithRedirect(rt.auth, provider);
      throw new Error('Redirecting to Facebook Sign-In…');
    }
    throw formatFirebaseAuthError(err);
  }
}

export async function signInWithEmail(email: string, password: string): Promise<UserCredential> {
  const rt = await ensureFirebaseReady();
  try {
    const cred = await rt.signInWithEmailAndPassword(rt.auth, email.trim(), password);
    setFirebaseSessionHint(true);
    return cred;
  } catch (err) {
    throw formatFirebaseAuthError(err);
  }
}

export async function createAccountWithEmail(
  email: string,
  password: string,
  displayName = '',
): Promise<UserCredential> {
  const rt = await ensureFirebaseReady();
  try {
    const cred = await rt.createUserWithEmailAndPassword(rt.auth, email.trim(), password);
    const cleanName = displayName.trim().slice(0, 80);
    if (cleanName) {
      await rt.updateProfile(cred.user, { displayName: cleanName });
    }
    setFirebaseSessionHint(true);
    return cred;
  } catch (err) {
    throw formatFirebaseAuthError(err);
  }
}

export async function logOut(): Promise<void> {
  setFirebaseSessionHint(false);
  if (!cachedRuntime && !hasFirebaseSessionHint()) {
    const hasDb = await detectExistingFirebaseDbSession();
    if (!hasDb) return;
  }
  const rt = await ensureFirebaseReady();
  await rt.signOut(rt.auth);
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const rt = await ensureFirebaseReady();
  await rt.auth.authStateReady();
  const user = rt.auth.currentUser;
  if (!user) {
    throw new Error('User must be signed in.');
  }
  const makeRequest = async (forceRefresh: boolean): Promise<Response> => {
    const token = await user.getIdToken(forceRefresh);
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (typeof init.body === 'string' && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return fetch(input, { ...init, headers });
  };
  const res = await makeRequest(false);
  if (res.status === 401) {
    return makeRequest(true);
  }
  return res;
}
