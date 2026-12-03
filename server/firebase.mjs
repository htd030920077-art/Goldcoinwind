import { applicationDefault, cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

export function services() {
  const projectId = process.env.FIREBASE_PROJECT_ID || 'goldcoinwin';
  if (!getApps().length) {
    const account = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    const parsed = account ? JSON.parse(account) : null;
    if (parsed && parsed.project_id !== projectId) throw Error('Firebase project mismatch');
    initializeApp({ projectId, credential: parsed ? cert(parsed) : applicationDefault() });
  }
  return { auth: getAuth(), db: getFirestore(), stamp: () => FieldValue.serverTimestamp() };
}
