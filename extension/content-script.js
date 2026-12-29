// Navi AI Scoped Content Script — Injected ONLY on user gesture into http://127.0.0.1:3200/*
// Never reads passwords, OTPs, identity tokens, or unrelated files (B01, B05, B12).

(() => {
  if (window.__NAVI_AI_PRACTICE_HELPER_READY__) return;
  window.__NAVI_AI_PRACTICE_HELPER_READY__ = true;

  const EXCLUDED_KEYWORDS = ['otp', 'token', 'password', 'signature', 'payment', 'declaration'];
  const FIELD_CONTRACT = {
    membershipVariant: { selector: '#application-type', expectedLabel: 'application type' },
    preferredBranch: { selector: '#branch-preference', expectedLabel: 'branch preference' },
  };

  function getControlLabel(el) {
    if (el.id) {
      const explicit = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (explicit && explicit.textContent) {
        return explicit.textContent.trim();
      }
    }
    const parentLabel = el.closest('label');
    return parentLabel && parentLabel.textContent ? parentLabel.textContent.trim() : '';
  }

  function inspectPracticeDom() {
    const signInForm = document.querySelector('form[data-navi-signin-page="true"]');
    if (signInForm) {
      return {
        isSignInPage: true,
        formVersion: null,
        step: 1,
        controls: [],
      };
    }

    const form = document.querySelector('form[data-navi-form-version]');
    if (!form) {
      return {
        isSignInPage: false,
        formVersion: null,
        step: 1,
        controls: [],
      };
    }

    const formVersion = form.getAttribute('data-navi-form-version');
    const step = form.getAttribute('data-navi-step') === '2' ? 2 : 1;
    const rawInputs = Array.from(form.querySelectorAll('select, input:not([type="hidden"]), textarea'));

    const controls = rawInputs.map((el) => {
      const label = getControlLabel(el);
      const isExcluded = EXCLUDED_KEYWORDS.some((kw) => label.toLowerCase().includes(kw));
      const inputType = el.tagName.toLowerCase() === 'input' ? el.getAttribute('type') || 'text' : undefined;
      return {
        selector: el.id ? `#${el.id}` : el.tagName.toLowerCase(),
        label,
        tagName: el.tagName.toLowerCase(),
        inputType,
        disabled: Boolean(el.disabled),
        // Never read values out of excluded OTP / credential / file controls!
        currentValue: isExcluded || inputType === 'file' ? '' : String(el.value || ''),
      };
    });

    const validationAlert = document.getElementById('validation-error');
    return {
      isSignInPage: false,
      formVersion,
      step,
      validationErrorText: validationAlert ? validationAlert.textContent.trim() : null,
      controls,
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string') return false;

    if (msg.type === 'NAVI_INSPECT_DOM') {
      sendResponse(inspectPracticeDom());
      return false;
    }

    if (msg.type === 'NAVI_FILL_APPROVED_FIELDS') {
      const snap = inspectPracticeDom();
      if (snap.isSignInPage || snap.formVersion !== msg.expectedFormVersion) {
        sendResponse({
          ok: false,
          reason: 'UNRECOGNIZED_FORM_VERSION',
        });
        return false;
      }

      // Check duplicate labels before touching DOM
      const counts = {};
      for (const c of snap.controls) {
        const key = (c.label || '').toLowerCase();
        if (key) counts[key] = (counts[key] || 0) + 1;
      }

      const overwriteSet = new Set(msg.allowOverwriteSelectors || []);
      const filled = [];
      const skippedConflicts = [];
      const pendingMutations = [];

      for (const [fieldKey, spec] of Object.entries(FIELD_CONTRACT)) {
        const desiredVal = msg.approvedFields ? msg.approvedFields[fieldKey] : undefined;
        if (!desiredVal) continue;

        if ((counts[spec.expectedLabel] || 0) > 1) {
          sendResponse({
            ok: false,
            reason: 'AMBIGUOUS_DUPLICATE_LABEL',
            label: spec.expectedLabel,
          });
          return false;
        }

        const el = document.querySelector(spec.selector);
        if (!el || el.disabled || getControlLabel(el).toLowerCase() !== spec.expectedLabel) {
          sendResponse({
            ok: false,
            reason: 'MISSING_OR_CHANGED_CONTROL',
            selector: spec.selector,
          });
          return false;
        }

        const existingVal = String(el.value || '').trim();
        if (existingVal && existingVal !== desiredVal && !overwriteSet.has(spec.selector)) {
          skippedConflicts.push({
            fieldKey,
            selector: spec.selector,
            existingVal,
            desiredVal,
          });
          continue;
        }

        pendingMutations.push({ el, fieldKey, selector: spec.selector, desiredVal });
      }

      requestAnimationFrame(() => {
        for (const item of pendingMutations) {
          item.el.value = item.desiredVal;
          item.el.dispatchEvent(new Event('change', { bubbles: true }));
          filled.push({ fieldKey: item.fieldKey, selector: item.selector, value: item.desiredVal });
        }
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
