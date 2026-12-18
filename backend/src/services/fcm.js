const fs = require('fs');
const admin = require('firebase-admin');
const env = require('../config/env');

let messagingClient = null;
let initialized = false;

function initFirebase() {
  if (initialized) return;
  initialized = true;

  try {
    let serviceAccount = null;

    if (env.firebaseServiceAccountJson && env.firebaseServiceAccountJson.trim()) {
      serviceAccount = JSON.parse(env.firebaseServiceAccountJson);
    } else if (
      env.firebaseServiceAccountPath &&
      env.firebaseServiceAccountPath.trim() &&
      fs.existsSync(env.firebaseServiceAccountPath.trim())
    ) {
      const raw = fs.readFileSync(env.firebaseServiceAccountPath.trim(), 'utf8');
      serviceAccount = JSON.parse(raw);
    }

    if (!serviceAccount) {
      if (env.nodeEnv !== 'test') {
        console.log('FCM disabled: no Firebase service account configured.');
      }
      return;
    }

    if (!admin.apps.length) {
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
      });
    }
    messagingClient = admin.messaging();
    console.log('Firebase Cloud Messaging initialized.');
  } catch (err) {
    console.warn('FCM initialization failed gracefully:', err.message);
    messagingClient = null;
  }
}

/**
 * Sends an FCM notification if configured; otherwise logs in non-test environments and resolves cleanly.
 * @param {string|null|undefined} fcmToken
 * @param {string} title
 * @param {string} body
 * @param {Record<string, string>} [data]
 */
async function sendPushNotification(fcmToken, title, body, data = {}) {
  initFirebase();
  if (!fcmToken) {
    return { sent: false, reason: 'NO_TOKEN' };
  }
  if (!messagingClient) {
    if (env.nodeEnv !== 'test') {
      console.log(`[FCM Mock/DryRun] -> token=${fcmToken.slice(0, 12)}... | ${title}: ${body}`);
    }
    return { sent: false, reason: 'FCM_NOT_CONFIGURED' };
  }

  try {
    const messageId = await messagingClient.send({
      token: fcmToken,
      notification: { title, body },
      data,
    });
    return { sent: true, messageId };
  } catch (err) {
    console.warn('Failed to send FCM push:', err.message);
    return { sent: false, reason: err.message };
  }
}

module.exports = { initFirebase, sendPushNotification };
