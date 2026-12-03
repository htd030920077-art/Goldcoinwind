import { createRequire } from 'node:module';

// Select Firebase Admin's CommonJS exports explicitly. Vercel must trace and ship
// the same package files that Node will load, including transitive dependencies.
const require = createRequire(import.meta.url);

export function services() {
  const { applicationDefault, cert, getApps, initializeApp } = require('firebase-admin/app');
  const { getAuth } = require('firebase-admin/auth');
  const { FieldValue, getFirestore } = require('firebase-admin/firestore');
  const projectId = process.env.FIREBASE_PROJECT_ID || 'goldcoinwin';
  if (!getApps().length) {
    const account = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    const parsed = account ? JSON.parse(account) : null;
    if (parsed && parsed.project_id !== projectId) throw Error('Firebase project mismatch');
    initializeApp({ projectId, credential: parsed ? cert(parsed) : applicationDefault() });
  }
  return { auth: getAuth(), db: getFirestore(), stamp: () => FieldValue.serverTimestamp() };
}
