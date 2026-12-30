// Navi AI Scoped Content Script — Injected ONLY into http://127.0.0.1:3200/* on explicit tab connection.
// Never reads or transmits raw page text, entered values, passwords, OTPs, identity tokens, file attachments, cookies, or arbitrary validation strings.

(() => {
  if (window.__NAVI_AI_PRACTICE_HELPER_READY__) return;
  window.__NAVI_AI_PRACTICE_HELPER_READY__ = true;

  const FIELD_CONTRACT = {
    applicationType: {
      selector: '#application-type',
      expectedName: 'applicationType',
      expectedLabel: 'application type',
      legacyAlias: 'membershipVariant',
    },
    branchPreference: {
      selector: '#branch-preference',
      expectedName: 'branchPreference',
      expectedLabel: 'branch preference',
      legacyAlias: 'preferredBranch',
    },
  };

  const dirtyFieldKeysSet = new Set();

  function getControlLabel(el) {
    if (el && el.id) {
      const explicit = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (explicit && explicit.textContent) {
        return explicit.textContent.trim();
      }
    }
    const parentLabel = el ? el.closest('label') : null;
    return parentLabel && parentLabel.textContent ? parentLabel.textContent.trim() : '';
  }

  function inspectStructuredCues() {
    const signInForm = document.querySelector('form[data-navi-signin-page="true"]');
    if (signInForm) {
      return {
        screenId: 'signin',
        formVersion: null,
        publicErrorCode: null,
        pausedReason: 'signin',
        dirtyFieldKeys: [],
      };
    }

    const receiptBox = document.querySelector('#practice-receipt-box[data-navi-screen="practice_receipt"]');
    if (receiptBox) {
      return {
        screenId: 'practice_receipt',
        formVersion: '3',
        publicErrorCode: null,
        pausedReason: null,
        dirtyFieldKeys: [],
      };
    }

    const form = document.querySelector('form[data-navi-form-version]');
    if (!form) {
      return {
        screenId: 'unrecognized',
        formVersion: null,
        publicErrorCode: null,
        pausedReason: 'origin_or_version_mismatch',
        dirtyFieldKeys: [],
      };
    }

    const formVersion = form.getAttribute('data-navi-form-version') || null;
    const stepAttr = form.getAttribute('data-navi-step');
    const screenId = stepAttr === '2' ? 'step_2' : stepAttr === '1' ? 'step_1' : 'unrecognized';

    // Only transmit allowlisted structured public error code when the required control is still empty!
    const errEl = document.getElementById('validation-error');
    const errCodeAttr = errEl ? errEl.getAttribute('data-navi-error-code') : null;
    const branchEl = document.querySelector('#branch-preference');
    const branchStillEmpty = !branchEl || !String(branchEl.value || '').trim();
    const publicErrorCode =
      errCodeAttr === 'branch_required' && branchStillEmpty ? 'branch_required' : null;

    const pausedReason =
      screenId === 'step_2'
        ? 'otp_or_token'
        : formVersion !== '3' || screenId === 'unrecognized'
          ? 'origin_or_version_mismatch'
          : null;

    return {
      screenId,
      formVersion,
      publicErrorCode,
      pausedReason,
      dirtyFieldKeys: Array.from(dirtyFieldKeysSet),
    };
  }

  function notifyCuesChanged() {
    try {
      chrome.runtime.sendMessage({
        type: 'NAVI_CONTENT_CUES_UPDATED',
        cues: inspectStructuredCues(),
      });
    } catch {
      // Extension context invalidated or unpaired
    }
  }

  function attachStepOneEditWatchers() {
    for (const [fieldKey, spec] of Object.entries(FIELD_CONTRACT)) {
      const el = document.querySelector(spec.selector);
      if (!el || el.dataset.naviEditWatcherAttached === '1') continue;
      el.dataset.naviEditWatcherAttached = '1';

      const onUserEdit = (ev) => {
        // Ignore programmatic event dispatched right after our own approved fill
        if (ev && ev.isTrusted === false && el.dataset.naviProgrammaticDispatch === '1') {
          return;
        }
        const current = String(el.value || '').trim();
        const lastFilled = el.dataset.naviLastFilled;
        if (lastFilled === undefined || current !== lastFilled) {
          dirtyFieldKeysSet.add(fieldKey);
          notifyCuesChanged();
        }
      };

      el.addEventListener('change', onUserEdit);
      el.addEventListener('input', onUserEdit);
    }
  }

  attachStepOneEditWatchers();

  // Observe structured page attribute changes without scraping text or input values
  const observer = new MutationObserver(() => {
    attachStepOneEditWatchers();
    notifyCuesChanged();
  });
  if (document.body) {
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-navi-step', 'data-navi-form-version', 'data-navi-error-code'],
    });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string') return false;

    if (msg.type === 'NAVI_ACKNOWLEDGE_PREVIEW') {
      dirtyFieldKeysSet.clear();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'NAVI_INSPECT_CUES' || msg.type === 'NAVI_INSPECT_DOM') {
      attachStepOneEditWatchers();
      const cues = inspectStructuredCues();
      sendResponse({
        cues,
        isSignInPage: cues.screenId === 'signin',
        formVersion: cues.formVersion,
        step: cues.screenId === 'step_2' ? 2 : 1,
      });
      return false;
    }

    if (msg.type === 'NAVI_FILL_APPROVED_FIELDS') {
      const cues = inspectStructuredCues();
      if (cues.screenId !== 'step_1' || cues.formVersion !== msg.expectedFormVersion) {
        sendResponse({
          ok: false,
          reason: 'UNRECOGNIZED_FORM_VERSION',
        });
        return false;
      }

      // Check duplicate labels across non-hidden controls before touching DOM
      const form = document.querySelector('form[data-navi-form-version]');
      const allControls = form
        ? Array.from(form.querySelectorAll('select, input:not([type="hidden"]), textarea'))
        : [];
      const labelCounts = {};
      for (const node of allControls) {
        const lbl = getControlLabel(node).toLowerCase();
        if (lbl) labelCounts[lbl] = (labelCounts[lbl] || 0) + 1;
      }

      const overwriteSet = new Set(msg.allowOverwriteSelectors || []);
      const filled = [];
      const skippedConflicts = [];
      const pendingMutations = [];

      for (const [fieldKey, spec] of Object.entries(FIELD_CONTRACT)) {
        const incoming = msg.approvedFields || {};
        const desiredVal = incoming[fieldKey] ?? incoming[spec.legacyAlias];
        if (!desiredVal) continue;

        if ((labelCounts[spec.expectedLabel] || 0) > 1) {
          sendResponse({
            ok: false,
            reason: 'AMBIGUOUS_DUPLICATE_LABEL',
            label: spec.expectedLabel,
          });
          return false;
        }

        const el = document.querySelector(spec.selector);
        // Require selector + name + data-navi-field + label contract match (label alone is insufficient!)
        if (
          !el ||
          el.disabled ||
          el.getAttribute('name') !== spec.expectedName ||
          el.getAttribute('data-navi-field') !== fieldKey ||
          getControlLabel(el).toLowerCase() !== spec.expectedLabel
        ) {
          sendResponse({
            ok: false,
            reason: 'MISSING_OR_CHANGED_CONTROL',
            selector: spec.selector,
          });
          return false;
        }

        // Never touch any control marked protected
        if (el.hasAttribute('data-navi-protected')) {
          continue;
        }

        // Preserve existing user edits unless explicitly re-previewed and confirmed!
        const existingVal = String(el.value || '').trim();
        const wasPreviouslyFilledByUs =
          el.dataset.naviLastFilled !== undefined && existingVal === el.dataset.naviLastFilled;
        if (
          existingVal &&
          existingVal !== desiredVal &&
          !wasPreviouslyFilledByUs &&
          !overwriteSet.has(spec.selector)
        ) {
          skippedConflicts.push({
            fieldKey,
            selector: spec.selector,
            desiredVal,
          });
          dirtyFieldKeysSet.add(fieldKey);
          continue;
        }

        pendingMutations.push({ el, fieldKey, selector: spec.selector, desiredVal });
      }

      requestAnimationFrame(() => {
        for (const item of pendingMutations) {
          item.el.dataset.naviLastFilled = item.desiredVal;
          item.el.dataset.naviProgrammaticDispatch = '1';
          item.el.value = item.desiredVal;
          item.el.dispatchEvent(new Event('change', { bubbles: true }));
          delete item.el.dataset.naviProgrammaticDispatch;
          dirtyFieldKeysSet.delete(item.fieldKey);
          filled.push({
            fieldKey: item.fieldKey,
            selector: item.selector,
            value: item.desiredVal,
          });
        }
        notifyCuesChanged();
        sendResponse({
          ok: true,
          filled,
          skippedConflicts,
        });
      });
      return true;
    }

    return false;
  });
})();
