// Navi AI Side Panel UI Controller (Zero inline scripts, zero TTS, zero remote requests)

const inspectBtn = document.getElementById('inspect-btn');
const approveFillBtn = document.getElementById('approve-fill-btn');
const revokeBtn = document.getElementById('revoke-btn');
const tabStatusText = document.getElementById('tab-status-text');
const resultBox = document.getElementById('result-box');
const resultText = document.getElementById('result-text');

function showResult(message) {
  resultBox.hidden = false;
  resultText.textContent = message;
}

inspectBtn.addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({ type: 'INSPECT_ACTIVE_FORM' });
  if (!res || !res.ok) {
    tabStatusText.textContent = `Cannot inspect tab: ${res?.error || 'Unknown error'}`;
    return;
  }
  if (res.mode === 'guidance_only') {
    tabStatusText.textContent = res.detail;
    return;
  }
  if (res.dom?.isSignInPage) {
    tabStatusText.textContent =
      'Practice sign-in screen detected. Click "Practice sign-in" on the page yourself.';
    return;
  }
  tabStatusText.textContent = `Connected to ${res.tabOrigin} (Form v${res.dom?.formVersion || '?'}, Step ${res.dom?.step || 1}).`;
});

approveFillBtn.addEventListener('click', async () => {
  const approvedFields = {};
  if (document.getElementById('approve-variant').checked) {
    approvedFields.membershipVariant = document.getElementById('pair-variant').value;
  }
  if (document.getElementById('approve-branch').checked) {
    approvedFields.preferredBranch = document.getElementById('pair-branch').value;
  }

  const pairRes = await chrome.runtime.sendMessage({
    type: 'SAVE_PAIRING',
    nonce: `local_${Date.now()}`,
    caseRevision: 1,
    approvedFields,
  });

  if (!pairRes || !pairRes.ok) {
    showResult(pairRes?.detail || pairRes?.error || 'Pairing rejected.');
    return;
  }

  const fillRes = await chrome.runtime.sendMessage({
    type: 'APPLY_APPROVED_FILL',
  });

  if (!fillRes || !fillRes.ok || !fillRes.fillResult?.ok) {
    showResult(
      `Stopped automated fill (${fillRes?.fillResult?.reason || fillRes?.error || 'unrecognized form'}). Follow read-only steps.`,
    );
    return;
  }

  const filledCount = fillRes.fillResult.filled?.length || 0;
  const skippedCount = fillRes.fillResult.skippedConflicts?.length || 0;
  showResult(
    `Filled ${filledCount} approved field(s). Preserved ${skippedCount} existing user edit(s). Complete attachments, token, and declaration yourself.`,
  );
});

revokeBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'REVOKE_PAIRING' });
  showResult('Form helper permission revoked. Your portal tab remains under your control.');
});
