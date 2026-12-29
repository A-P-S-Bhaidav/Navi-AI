// Navi AI Scoped Practice Form Helper — Manifest V3 Service Worker
// Strictly adheres to MV3 rules: top-level event listeners, chrome.storage.session state (zero global state),
// scoped host allowlist (http://127.0.0.1:3200 only), and openPanelOnActionClick.

const PERMITTED_PORTAL_ORIGIN = 'http://127.0.0.1:3200';
const SUPPORTED_FORM_VERSION = '3';
const SESSION_KEY = 'naviPairingGrant';

chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch((err) => console.error('[Navi MV3] Failed to configure sidePanel behavior:', err));

// Revoke temporary pairing automatically if the paired tab navigates away from the permitted origin (B08)
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!changeInfo.url && changeInfo.status !== 'complete') return;
  const currentUrl = changeInfo.url || tab.url || '';
  if (!currentUrl) return;

  chrome.storage.session.get([SESSION_KEY]).then((stored) => {
    const grant = stored[SESSION_KEY];
    if (!grant || grant.pairedTabId !== tabId) return;

    let origin = '';
    try {
      origin = new URL(currentUrl).origin;
    } catch {
      origin = '';
    }

    if (origin !== PERMITTED_PORTAL_ORIGIN) {
      chrome.storage.session.remove([SESSION_KEY]);
    }
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.session.get([SESSION_KEY]).then((stored) => {
    const grant = stored[SESSION_KEY];
    if (grant && grant.pairedTabId === tabId) {
      chrome.storage.session.remove([SESSION_KEY]);
    }
  });
});

async function handleExtensionMessage(msg) {
  if (!msg || typeof msg.type !== 'string') {
    return { ok: false, error: 'INVALID_MESSAGE_SCHEMA' };
  }

  if (msg.type === 'SAVE_PAIRING') {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!activeTab || !activeTab.id || !activeTab.url) {
      return { ok: false, error: 'NO_ACTIVE_TAB' };
    }
    const tabOrigin = new URL(activeTab.url).origin;
    if (tabOrigin !== PERMITTED_PORTAL_ORIGIN) {
      return {
        ok: false,
        error: 'UNPERMITTED_ORIGIN',
        detail: 'Automated form preview is restricted to the local fictional practice portal (127.0.0.1:3200).',
      };
    }

    const record = {
      nonce: String(msg.nonce || ''),
      pairedTabId: activeTab.id,
      tabOrigin,
      caseRevision: Number(msg.caseRevision || 0),
      approvedFields: msg.approvedFields || {},
      expiresAtMs: Date.now() + 180000,
    };
    await chrome.storage.session.set({ [SESSION_KEY]: record });
    return { ok: true, pairing: record };
  }

  if (msg.type === 'REVOKE_PAIRING') {
    await chrome.storage.session.remove([SESSION_KEY]);
    return { ok: true, revoked: true };
  }

  if (msg.type === 'INSPECT_ACTIVE_FORM') {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!activeTab || !activeTab.id || !activeTab.url) {
      return { ok: false, error: 'NO_ACTIVE_TAB' };
    }
    const tabOrigin = new URL(activeTab.url).origin;
    if (tabOrigin !== PERMITTED_PORTAL_ORIGIN) {
      return {
        ok: true,
        mode: 'guidance_only',
        tabOrigin,
        detail: 'Unsupported external website. Navi AI does not read or modify this page.',
      };
    }

    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: activeTab.id },
      files: ['content-script.js'],
    }).then(() =>
      chrome.tabs.sendMessage(activeTab.id, { type: 'NAVI_INSPECT_DOM' }).then((r) => [{ result: r }])
    );

    const stored = await chrome.storage.session.get([SESSION_KEY]);
    const grant = stored[SESSION_KEY] || null;
    if (grant && Date.now() >= grant.expiresAtMs) {
      await chrome.storage.session.remove([SESSION_KEY]);
    }

    return {
      ok: true,
      tabId: activeTab.id,
      tabOrigin,
      supportedFormVersion: SUPPORTED_FORM_VERSION,
      dom: result,
      pairing: grant && Date.now() < grant.expiresAtMs ? grant : null,
    };
  }

  if (msg.type === 'APPLY_APPROVED_FILL') {
    const stored = await chrome.storage.session.get([SESSION_KEY]);
    const grant = stored[SESSION_KEY];
    if (!grant || Date.now() >= grant.expiresAtMs) {
      await chrome.storage.session.remove([SESSION_KEY]);
      return { ok: false, error: 'PAIRING_EXPIRED_OR_REVOKED' };
    }

    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!activeTab || !activeTab.id || !activeTab.url) {
      return { ok: false, error: 'NO_ACTIVE_TAB' };
    }
    if (new URL(activeTab.url).origin !== PERMITTED_PORTAL_ORIGIN) {
      await chrome.storage.session.remove([SESSION_KEY]);
      return { ok: false, error: 'ORIGIN_CHANGED' };
    }

    const fillResult = await chrome.tabs.sendMessage(activeTab.id, {
      type: 'NAVI_FILL_APPROVED_FIELDS',
      expectedFormVersion: SUPPORTED_FORM_VERSION,
      approvedFields: grant.approvedFields,
      allowOverwriteSelectors: msg.allowOverwriteSelectors || [],
    });
    return { ok: true, fillResult };
  }

  return { ok: false, error: 'UNKNOWN_MESSAGE_TYPE' };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  handleExtensionMessage(message)
    .then((res) => sendResponse(res))
    .catch((err) =>
      sendResponse({ ok: false, error: err instanceof Error ? err.message : 'EXTENSION_ERROR' }),
    );
  return true; // Required for async sendResponse in MV3
});
