import { initializeApp } from 'firebase/app'
import { getAuth, connectAuthEmulator } from 'firebase/auth'

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'kumamototax.firebaseapp.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'kumamototax',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'kumamototax.firebasestorage.app',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}

const app = initializeApp(firebaseConfig)
export const auth = getAuth(app)

// E2E 用: VITE_FIREBASE_AUTH_EMULATOR_HOST(例 127.0.0.1:9099)があるときだけエミュレータに接続する。
// 未設定なら従来と完全に同じ動作。
const authEmulatorHost = import.meta.env.VITE_FIREBASE_AUTH_EMULATOR_HOST
if (authEmulatorHost) {
  connectAuthEmulator(auth, `http://${authEmulatorHost}`, { disableWarnings: true })
}

export default app
