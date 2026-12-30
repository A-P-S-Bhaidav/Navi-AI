// Navi AI Scoped Practice Form Helper — Manifest V3 Service Worker
// Strictly adheres to MV3 rules: top-level event listeners, async/await (zero .then() chains),
// chrome.storage.session state (zero global mutable state), scoped host allowlist (http://127.0.0.1:3200/*),
// and openPanelOnActionClick.

const PERMITTED_PORTAL_ORIGIN = 'http://127.0.0.1:3200';
const SUPPORTED_FORM_VERSION = '3';
const SESSION_KEY = 'naviPairingGrant';
const REVOKED_KEY = 'naviRevokedNonces';

(async () => {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (err) {
    console.error('[Navi MV3] Failed to configure sidePanel behavior:', err);
  }
})();

async function getStoredPairing() {
  const stored = await chrome.storage.session.get([SESSION_KEY, REVOKED_KEY]);
  const grant = stored[SESSION_KEY] || null;
  const revokedNonces = Array.isArray(stored[REVOKED_KEY]) ? stored[REVOKED_KEY] : [];
  if (grant && (Date.now() >= grant.expiresAtMs || revokedNonces.includes(grant.nonce))) {
    await chrome.storage.session.remove([SESSION_KEY]);
    return { grant: null, revokedNonces };
  }
  return { grant, revokedNonces };
}

async function markNonceRevokedLocally(nonce) {
  const { revokedNonces } = await getStoredPairing();
  const next = nonce && !revokedNonces.includes(nonce) ? [...revokedNonces, nonce] : revokedNonces;
  await chrome.storage.session.set({ [REVOKED_KEY]: next });
  await chrome.storage.session.remove([SESSION_KEY]);
}

async function postToNaviServer(appOrigin, payload) {
  const cleanAppOrigin = String(appOrigin || 'http://127.0.0.1:3000').replace(/\/+$/, '');
  const res = await fetch(`${cleanAppOrigin}/api/v1/portal/extension`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  return { status: res.status, ok: res.ok && Boolean(data.ok), data };
}

async function injectAndInspectTab(tabId) {
  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['content-script.js'],
  });
  const resp = await chrome.tabs.sendMessage(tabId, { type: 'NAVI_INSPECT_CUES' });
  return (
    resp?.cues || {
      screenId: 'unrecognized',
      formVersion: null,
      publicErrorCode: null,
      pausedReason: 'origin_or_version_mismatch',
      dirtyFieldKeys: [],
    }
  );
}

// Automatically observe page transitions on the paired tab (Sign-in -> Step 1 -> Step 2 -> Receipt)
// and stop immediately if the paired tab leaves http://127.0.0.1:3200!
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (!changeInfo.url && changeInfo.status !== 'complete') return;
  const { grant } = await getStoredPairing();
  if (!grant || grant.pairedTabId !== tabId) return;

  const currentUrl = changeInfo.url || tab.url || '';
  if (!currentUrl) return;

  let origin = '';
  try {
    origin = new URL(currentUrl).origin;
  } catch {
    origin = '';
  }

  if (origin !== PERMITTED_PORTAL_ORIGIN || origin !== grant.tabOrigin) {
    try {
      await postToNaviServer(grant.appOrigin, {
        action: 'report_cues',
        nonce: grant.nonce,
        tabId,
        tabOrigin: origin || 'https://untrusted.invalid',
        cues: {
          screenId: 'unrecognized',
          formVersion: null,
          publicErrorCode: null,
          pausedReason: 'origin_or_version_mismatch',
          dirtyFieldKeys: [],
        },
      });
    } catch {
      // ignore network error during teardown
    }
    await markNonceRevokedLocally(grant.nonce);
    return;
  }

  if (changeInfo.status === 'complete') {
    try {
      const cues = await injectAndInspectTab(tabId);
      const syncRes = await postToNaviServer(grant.appOrigin, {
        action: 'report_cues',
        nonce: grant.nonce,
        tabId,
        tabOrigin: origin,
        cues,
      });
      if (syncRes.data?.revoked) {
        await markNonceRevokedLocally(grant.nonce);
      } else if (syncRes.data?.livePortalState) {
        await chrome.storage.session.set({
          [SESSION_KEY]: { ...grant, lastLiveState: syncRes.data.livePortalState },
        });
      }
    } catch {
      // tab closed or navigated concurrently
    }
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { grant } = await getStoredPairing();
  if (grant && grant.pairedTabId === tabId) {
    try {
      await postToNaviServer(grant.appOrigin, {
        action: 'revoke_tab',
        nonce: grant.nonce,
      });
    } catch {
      // ignore
    }
    await markNonceRevokedLocally(grant.nonce);
  }
});

async function resolveTargetPracticeTab() {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (activeTab && activeTab.id && activeTab.url && !activeTab.url.startsWith('chrome-extension://')) {
    return activeTab;
  }
  const allTabs = await chrome.tabs.query({ currentWindow: true });
  const portalTab = allTabs.find((t) => t.id && t.url && t.url.startsWith(PERMITTED_PORTAL_ORIGIN));
  return portalTab || activeTab || null;
}

async function handleExtensionMessage(msg, sender) {
  if (!msg || typeof msg.type !== 'string') {
    return { ok: false, error: 'INVALID_MESSAGE_SCHEMA' };
  }

  // Real-time cue notification from content-script.js (e.g., user edited a field while preview was open)
  if (msg.type === 'NAVI_CONTENT_CUES_UPDATED') {
    const { grant } = await getStoredPairing();
    const senderTabId = sender?.tab?.id;
    if (!grant || !senderTabId || grant.pairedTabId !== senderTabId) {
      return { ok: false, ignored: true };
    }
    const senderOrigin = sender?.tab?.url ? new URL(sender.tab.url).origin : '';
    const syncRes = await postToNaviServer(grant.appOrigin, {
      action: 'report_cues',
      nonce: grant.nonce,
      tabId: senderTabId,
      tabOrigin: senderOrigin || grant.tabOrigin,
      cues: msg.cues,
    });
    if (syncRes.data?.revoked) {
      await markNonceRevokedLocally(grant.nonce);
      return { ok: false, revoked: true };
    }
    if (syncRes.data?.livePortalState) {
      await chrome.storage.session.set({
        [SESSION_KEY]: { ...grant, lastLiveState: syncRes.data.livePortalState },
      });
    }
    return { ok: true, livePortalState: syncRes.data?.livePortalState || null };
  }

  if (msg.type === 'GET_HELPER_STATUS') {
    const { grant } = await getStoredPairing();
    return { ok: true, pairing: grant };
  }

  if (msg.type === 'CONNECT_PAIRED_TAB') {
    const nonce = String(msg.nonce || '').trim();
    const appOrigin = String(msg.appOrigin || 'http://127.0.0.1:3000').trim().replace(/\/+$/, '');
    if (!nonce.startsWith('pair_')) {
      return {
        ok: false,
        error: 'INVALID_PAIRING_CODE',
        detail: 'Enter a valid short-lived pairing code generated by "Connect this tab" in Navi AI.',
      };
    }

    const { revokedNonces } = await getStoredPairing();
    if (revokedNonces.includes(nonce)) {
      return {
        ok: false,
        error: 'PAIRING_ALREADY_REVOKED',
        detail: 'This pairing code was stopped and cannot be reused even after reloading.',
      };
    }

    const targetTab = msg.explicitTabId
      ? await chrome.tabs.get(Number(msg.explicitTabId))
      : await resolveTargetPracticeTab();
    if (!targetTab || !targetTab.id || !targetTab.url) {
      return { ok: false, error: 'NO_ACTIVE_TAB', detail: 'Open the practice portal tab first.' };
    }

    const tabOrigin = new URL(targetTab.url).origin;
    if (tabOrigin !== PERMITTED_PORTAL_ORIGIN) {
      return {
        ok: false,
        error: 'UNPERMITTED_ORIGIN',
        detail: `Automated form observation is restricted to ${PERMITTED_PORTAL_ORIGIN}. Plain guidance remains available in Navi AI.`,
      };
    }

    const cues = await injectAndInspectTab(targetTab.id);
    const connectRes = await postToNaviServer(appOrigin, {
      action: 'connect_tab',
      nonce,
      tabId: targetTab.id,
      tabOrigin,
      cues,
    });

    if (!connectRes.ok) {
      if (connectRes.data?.revoked) {
        await markNonceRevokedLocally(nonce);
      }
      return {
        ok: false,
        error: connectRes.data?.code || 'PAIRING_REJECTED',
        detail: connectRes.data?.message || 'Navi AI rejected this pairing.',
        livePortalState: connectRes.data?.livePortalState || null,
      };
    }

    const record = {
      nonce,
      appOrigin,
      pairedTabId: targetTab.id,
      tabOrigin,
      expiresAtMs: Date.now() + 180000,
      lastLiveState: connectRes.data.livePortalState,
    };
    await chrome.storage.session.set({ [SESSION_KEY]: record });
    return {
      ok: true,
      pairing: record,
      livePortalState: connectRes.data.livePortalState,
    };
  }

  if (msg.type === 'INSPECT_ACTIVE_FORM') {
    const targetTab = await resolveTargetPracticeTab();
    if (!targetTab || !targetTab.id || !targetTab.url) {
      return { ok: false, error: 'NO_ACTIVE_TAB' };
    }
    const tabOrigin = new URL(targetTab.url).origin;
    if (tabOrigin !== PERMITTED_PORTAL_ORIGIN) {
      return {
        ok: true,
        mode: 'guidance_only',
        tabOrigin,
        detail: 'Unsupported external website. Navi AI does not read or modify this page.',
      };
    }

    const cues = await injectAndInspectTab(targetTab.id);
    const { grant } = await getStoredPairing();
    if (grant && grant.pairedTabId === targetTab.id) {
      const syncRes = await postToNaviServer(grant.appOrigin, {
        action: 'report_cues',
        nonce: grant.nonce,
        tabId: targetTab.id,
        tabOrigin,
        cues,
      });
      if (syncRes.data?.revoked) {
        await markNonceRevokedLocally(grant.nonce);
        return {
          ok: false,
          error: syncRes.data?.code || 'PAIRING_REVOKED_OR_EXPIRED',
          detail: syncRes.data?.message || 'Helper was stopped or session expired.',
        };
      }
      return {
        ok: true,
        tabId: targetTab.id,
        tabOrigin,
        supportedFormVersion: SUPPORTED_FORM_VERSION,
        cues,
        livePortalState: syncRes.data?.livePortalState || null,
        pairing: grant,
      };
    }

    return {
      ok: true,
      tabId: targetTab.id,
      tabOrigin,
      supportedFormVersion: SUPPORTED_FORM_VERSION,
      cues,
      pairing: null,
    };
  }

  if (msg.type === 'PROPOSE_PREVIEW') {
    const { grant } = await getStoredPairing();
    if (!grant) {
      return {
        ok: false,
        error: 'NOT_CONNECTED',
        detail: 'Connect this tab with a valid Navi AI pairing code before previewing fields.',
      };
    }
    const previewRes = await postToNaviServer(grant.appOrigin, {
      action: 'propose_preview',
      nonce: grant.nonce,
      fields: msg.fields || {},
    });
    if (!previewRes.ok) {
      return {
        ok: false,
        error: previewRes.data?.code || 'PREVIEW_REJECTED',
        detail: previewRes.data?.message || 'Could not approve preview.',
      };
    }
    try {
      await chrome.tabs.sendMessage(grant.pairedTabId, { type: 'NAVI_ACKNOWLEDGE_PREVIEW' });
    } catch {
      // ignore if tab has not injected content-script yet
    }
    const updatedGrant = {
      ...grant,
      approvedPreviewFields: previewRes.data.approvedPreviewFields,
      lastLiveState: previewRes.data.livePortalState,
    };
    await chrome.storage.session.set({ [SESSION_KEY]: updatedGrant });
    return {
      ok: true,
      approvedPreviewFields: previewRes.data.approvedPreviewFields,
      livePortalState: previewRes.data.livePortalState,
    };
  }

  if (msg.type === 'APPLY_APPROVED_FILL') {
    const { grant } = await getStoredPairing();
    if (!grant) {
      return {
        ok: false,
        error: 'PAIRING_EXPIRED_OR_REVOKED',
        detail: 'Helper is not connected. Re-connect the tab in Navi AI.',
      };
    }

    const targetTab = await chrome.tabs.get(grant.pairedTabId);
    if (!targetTab || !targetTab.id || !targetTab.url) {
      await markNonceRevokedLocally(grant.nonce);
      return { ok: false, error: 'NO_ACTIVE_TAB' };
    }
    const tabOrigin = new URL(targetTab.url).origin;
    if (tabOrigin !== PERMITTED_PORTAL_ORIGIN || tabOrigin !== grant.tabOrigin) {
      await markNonceRevokedLocally(grant.nonce);
      return { ok: false, error: 'ORIGIN_CHANGED' };
    }

    // Re-check cues immediately before authorizing fill so any in-page user edit invalidates stale preview!
    const latestCues = await injectAndInspectTab(targetTab.id);
    const cueSync = await postToNaviServer(grant.appOrigin, {
      action: 'report_cues',
      nonce: grant.nonce,
      tabId: targetTab.id,
      tabOrigin,
      cues: latestCues,
    });
    if (!cueSync.ok) {
      if (cueSync.data?.revoked) {
        await markNonceRevokedLocally(grant.nonce);
      }
      return {
        ok: false,
        error: cueSync.data?.code || 'CUES_REJECTED',
        detail: cueSync.data?.message || 'Stopped automated fill.',
      };
    }

    const authRes = await postToNaviServer(grant.appOrigin, {
      action: 'authorize_fill',
      nonce: grant.nonce,
      tabId: targetTab.id,
      tabOrigin,
    });
    if (!authRes.ok) {
      return {
        ok: false,
        error: authRes.data?.code || 'FILL_NOT_AUTHORIZED',
        detail:
          authRes.data?.message ||
          'Preview is missing or changed after your edit. Click "Preview fields" again.',
      };
    }

    const fillResult = await chrome.tabs.sendMessage(targetTab.id, {
      type: 'NAVI_FILL_APPROVED_FIELDS',
      expectedFormVersion: SUPPORTED_FORM_VERSION,
      approvedFields: authRes.data.approvedFields,
      allowOverwriteSelectors: msg.allowOverwriteSelectors || [],
    });
    return {
      ok: true,
      fillResult,
      livePortalState: authRes.data.livePortalState,
    };
  }

  if (msg.type === 'REVOKE_PAIRING' || msg.type === 'STOP_HELPING') {
    const { grant } = await getStoredPairing();
    if (grant) {
      try {
        await postToNaviServer(grant.appOrigin, {
          action: 'revoke_tab',
          nonce: grant.nonce,
        });
      } catch {
        // local revocation still enforced below
      }
      await markNonceRevokedLocally(grant.nonce);
    } else {
      await chrome.storage.session.remove([SESSION_KEY]);
    }
    return { ok: true, revoked: true };
  }

  return { ok: false, error: 'UNKNOWN_MESSAGE_TYPE' };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      const res = await handleExtensionMessage(message, sender);
      sendResponse(res);
    } catch (err) {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : 'EXTENSION_ERROR',
      });
    }
  })();
  return true;
});
