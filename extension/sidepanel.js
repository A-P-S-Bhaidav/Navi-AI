// Navi AI Side Panel UI Controller (Zero inline scripts, zero TTS, server-synchronized short-lived pairing)

const appOriginInput = document.getElementById('navi-app-origin');
const nonceInput = document.getElementById('pairing-nonce-input');
const connectTabBtn = document.getElementById('connect-tab-btn');
const inspectBtn = document.getElementById('inspect-btn');
const previewFieldsBtn = document.getElementById('preview-fields-btn');
const approveFillBtn = document.getElementById('approve-fill-btn');
const revokeBtn = document.getElementById('revoke-btn');
const tabStatusText = document.getElementById('tab-status-text');
const liveInstructionText = document.getElementById('live-instruction-text');
const resultBox = document.getElementById('result-box');
const resultText = document.getElementById('result-text');

function showResult(message) {
  resultBox.hidden = false;
  resultText.textContent = message;
}

function renderLiveState(liveState, fallbackText) {
  const isConnected = Boolean(liveState && liveState.connected);
  connectTabBtn.className = isConnected ? 'sp-btn-secondary' : 'sp-btn-primary';
  approveFillBtn.className =
    isConnected && liveState.screenId === 'step_1' ? 'sp-btn-primary' : 'sp-btn-secondary';

  if (!liveState) {
    tabStatusText.textContent = fallbackText || 'Disconnected.';
    liveInstructionText.hidden = true;
    liveInstructionText.textContent = '';
    return;
  }
  const screenMap = {
    signin: 'Paused on Practice Sign-In',
    step_1: 'Connected · Step 1 of 2 (Form v3)',
    step_2: 'Connected · Step 2 of 2 — Paused on Protected Controls',
    practice_receipt: 'Connected · Practice Receipt Page',
    unrecognized: 'Stopped · Unrecognized Form or Version',
  };
  tabStatusText.textContent = screenMap[liveState.screenId] || `Connected to ${liveState.tabOrigin}`;
  if (liveState.nextInstructionEn) {
    liveInstructionText.hidden = false;
    liveInstructionText.textContent = liveState.nextInstructionEn;
  } else {
    liveInstructionText.hidden = true;
  }
}

function collectSelectedFields() {
  const fields = {};
  if (document.getElementById('approve-variant').checked) {
    fields.applicationType = document.getElementById('pair-variant').value;
  }
  if (document.getElementById('approve-branch').checked) {
    fields.branchPreference = document.getElementById('pair-branch').value;
  }
  return fields;
}

// Allow optional ?appOrigin=...&nonce=...&tabId=... query parameters when opened by user/test harness
(async () => {
  const params = new URLSearchParams(window.location.search);
  if (params.get('appOrigin')) {
    appOriginInput.value = params.get('appOrigin');
  }
  if (params.get('nonce')) {
    nonceInput.value = params.get('nonce');
  }
  const status = await chrome.runtime.sendMessage({ type: 'GET_HELPER_STATUS' });
  if (status?.ok && status.pairing) {
    appOriginInput.value = status.pairing.appOrigin || appOriginInput.value;
    nonceInput.value = status.pairing.nonce || nonceInput.value;
    renderLiveState(status.pairing.lastLiveState, `Connected to tab #${status.pairing.pairedTabId}`);
  }
})();

connectTabBtn.addEventListener('click', async () => {
  const params = new URLSearchParams(window.location.search);
  const explicitTabId = params.get('tabId') ? Number(params.get('tabId')) : undefined;
  const res = await chrome.runtime.sendMessage({
    type: 'CONNECT_PAIRED_TAB',
    appOrigin: appOriginInput.value,
    nonce: nonceInput.value,
    explicitTabId,
  });
  if (!res || !res.ok) {
    renderLiveState(res?.livePortalState || null, res?.detail || res?.error || 'Pairing rejected.');
    showResult(res?.detail || res?.error || 'Pairing rejected.');
    return;
  }
  renderLiveState(res.livePortalState);
  showResult('Tab connected with short-lived read-only step observation (0 writes authorized).');
});

inspectBtn.addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: 'INSPECT_ACTIVE_FORM' });
  if (!res || !res.ok) {
    renderLiveState(null, res?.detail || `Cannot inspect tab: ${res?.error || 'Unknown error'}`);
    showResult(res?.detail || res?.error || 'Inspection stopped.');
    return;
  }
  if (res.mode === 'guidance_only') {
    renderLiveState(null, res.detail);
    return;
  }
  if (res.livePortalState) {
    renderLiveState(res.livePortalState);
    return;
  }
  if (res.cues?.screenId === 'signin') {
    renderLiveState(
      null,
      'Practice sign-in screen detected. Click "Practice sign-in" on the page yourself.',
    );
    return;
  }
  renderLiveState(
    null,
    `Observed ${res.tabOrigin} (${res.cues?.screenId || 'step_1'}, Form v${res.cues?.formVersion || '?'}).`,
  );
});

previewFieldsBtn.addEventListener('click', async () => {
  const fields = collectSelectedFields();
  const res = await chrome.runtime.sendMessage({
    type: 'PROPOSE_PREVIEW',
    fields,
  });
  if (!res || !res.ok) {
    showResult(res?.detail || res?.error || 'Preview rejected.');
    return;
  }
  renderLiveState(res.livePortalState);
  const summary = Object.entries(res.approvedPreviewFields || {})
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');
  showResult(`Preview approved (${summary || 'none'}). Click "Fill reviewed fields" to enter them.`);
});

approveFillBtn.addEventListener('click', async () => {
  const fillRes = await chrome.runtime.sendMessage({
    type: 'APPLY_APPROVED_FILL',
  });
  if (!fillRes || !fillRes.ok || !fillRes.fillResult?.ok) {
    showResult(
      fillRes?.detail ||
        `Stopped automated fill (${fillRes?.fillResult?.reason || fillRes?.error || 'preview required'}).`,
    );
    return;
  }
  if (fillRes.livePortalState) {
    renderLiveState(fillRes.livePortalState);
  }
  const filledCount = fillRes.fillResult.filled?.length || 0;
  const skippedCount = fillRes.fillResult.skippedConflicts?.length || 0;
  showResult(
    `Filled ${filledCount} approved field(s). Preserved ${skippedCount} existing user edit(s). Complete attachments, token, and declaration yourself.`,
  );
});

revokeBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'STOP_HELPING' });
  renderLiveState(null, 'Stopped helping. Access removed across reloads.');
  showResult('Form helper permission revoked. Your portal tab remains under your control.');
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'session' || !changes.naviPairingGrant) return;
  const nextVal = changes.naviPairingGrant.newValue;
  if (!nextVal) {
    renderLiveState(null, 'Stopped helping or pairing expired.');
  } else if (nextVal.lastLiveState) {
    renderLiveState(nextVal.lastLiveState);
  }
});
