import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const clientProjectId = (process.env['VITE_FIREBASE_PROJECT_ID'] || firebaseConfig.projectId || '').trim();
const envServerProjectId = (process.env['FIREBASE_PROJECT_ID'] || '').trim();
if (envServerProjectId && clientProjectId && envServerProjectId !== clientProjectId) {
  console.warn(
    `[FirebaseAdmin] FIREBASE_PROJECT_ID ("${envServerProjectId}") does not match the client Firebase project ("${clientProjectId}"). Using "${clientProjectId}" to verify tokens. Update or remove the stale FIREBASE_PROJECT_ID secret.`,
  );
}
const projectId = clientProjectId || envServerProjectId;

const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      projectId,
    });

export const adminAuth = getAuth(adminApp);
