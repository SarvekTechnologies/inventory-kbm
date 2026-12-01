import { getApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { initializeAppCheck, ReCaptchaEnterpriseProvider, type AppCheck } from "firebase/app-check";
import { connectAuthEmulator, getAuth, type Auth } from "firebase/auth";
import {
  connectFirestoreEmulator,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from "firebase/firestore";
// import { connectStorageEmulator, getStorage, type FirebaseStorage } from "firebase/storage";
import { getClientEnv } from "@/frontend/lib/env";

/**
 * Browser-side Firebase. Used for authentication and READ-ONLY Firestore
 * queries (guarded by Security Rules).
 * All writes to business data go through server Route Handlers.
 *
 * Everything is initialised lazily on first use and only in the browser.
 */

declare global {
  var FIREBASE_APPCHECK_DEBUG_TOKEN: boolean | string | undefined;
}

interface ClientFirebase {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  // storage: FirebaseStorage;
  /** null when App Check is not configured (e.g. emulators, local dev without a site key). */
  appCheck: AppCheck | null;
}

let instance: ClientFirebase | undefined;

function init(): ClientFirebase {
  if (typeof window === "undefined") {
    throw new Error("lib/firebase/client must only be used in the browser");
  }

  const env = getClientEnv();
  const app = getApps().length
    ? getApp()
    : initializeApp({
        apiKey: env.NEXT_PUBLIC_FIREBASE_API_KEY,
        authDomain: env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
        projectId: env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
        // storageBucket: env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
        messagingSenderId: env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
        appId: env.NEXT_PUBLIC_FIREBASE_APP_ID,
      });

  let appCheck: AppCheck | null = null;
  if (env.NEXT_PUBLIC_FIREBASE_APPCHECK_SITE_KEY && !env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS) {
    if (process.env.NODE_ENV !== "production") {
      // Prints a debug token in the console; register it in Firebase console → App Check.
      globalThis.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
    }
    appCheck = initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(env.NEXT_PUBLIC_FIREBASE_APPCHECK_SITE_KEY),
      isTokenAutoRefreshEnabled: true,
    });
  }

  const auth = getAuth(app);

  // Persistent IndexedDB cache → cached inventory stays readable offline (Phase 14).
  const db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });

  // Cloud Storage disabled (Spark plan).
  // const storage = getStorage(app);

  if (env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS) {
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    connectFirestoreEmulator(db, "127.0.0.1", 8080);
    // connectStorageEmulator(storage, "127.0.0.1", 9199);
  }

  return { app, auth, db, /* storage, */ appCheck };
}

export function getClientFirebase(): ClientFirebase {
  instance ??= init();
  return instance;
}
