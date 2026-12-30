import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, expect, test, type BrowserContext } from '@playwright/test';
import { startPracticePortalServer } from '../../scripts/practice-portal-server';

async function allocateEphemeralPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Could not allocate ephemeral port')));
        return;
      }
      const p = addr.port;
      srv.close((err) => (err ? reject(err) : resolve(p)));
    });
  });
}

async function isPortOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host: '127.0.0.1', port });
    sock.setTimeout(400);
    sock.once('connect', () => {
      sock.destroy();
      resolve(true);
    });
    sock.once('error', () => {
      sock.destroy();
      resolve(false);
    });
    sock.once('timeout', () => {
      sock.destroy();
      resolve(false);
    });
  });
}

async function terminateProcessGroup(proc: ChildProcess | null, port: number): Promise<void> {
  if (!proc) return;
  const pid = proc.pid;
  const exited =
    proc.exitCode !== null || proc.signalCode !== null
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          proc.once('exit', () => resolve());
          proc.once('close', () => resolve());
        });

  if (pid && proc.exitCode === null && proc.signalCode === null) {
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try {
        proc.kill('SIGTERM');
      } catch {
        // already dead
      }
    }
  }

  await Promise.race([exited, new Promise((r) => setTimeout(r, 4_000))]);

  if (pid && proc.exitCode === null && proc.signalCode === null) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        proc.kill('SIGKILL');
      } catch {
        // already dead
      }
    }
    await Promise.race([exited, new Promise((r) => setTimeout(r, 2_000))]);
  }

  for (let i = 0; i < 20; i++) {
    if (!(await isPortOpen(port))) return;
    await new Promise((r) => setTimeout(r, 100));
  }
}

test.describe('Loaded Chromium MV3 Extension + Controlled River Library Practice Portal E2E', () => {
  test.setTimeout(120_000);

  let simServerProc: ChildProcess | null = null;
  let simPort = 0;
  let simOrigin = '';
  let practicePortal: Awaited<ReturnType<typeof startPracticePortalServer>> | null = null;
  let profileDir = '';
  let extContext: BrowserContext | null = null;
  let extensionId = '';

  test.beforeAll(async () => {
    // 1. Start controlled River Library fictional practice portal on 127.0.0.1:3200
    practicePortal = await startPracticePortalServer(3200);

    // 2. Start isolated Next.js simulation server (zero paid calls)
    simPort = await allocateEphemeralPort();
    simOrigin = `http://127.0.0.1:${simPort}`;
    const nextBin = path.join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next');

    simServerProc = spawn(
      process.execPath,
      [nextBin, 'start', '--hostname', '127.0.0.1', '--port', String(simPort)],
      {
        cwd: process.cwd(),
        detached: true,
        env: {
          ...process.env,
          NO_PROXY: '127.0.0.1,localhost',
          no_proxy: '127.0.0.1,localhost',
          NODE_ENV: 'production',
          DEPLOYMENT_POLICY: 'simulation',
          PACK_MODE: 'demo',
          PROVIDER_MODE: 'fixture',
          PAID_PROVIDER_KILL_SWITCH: 'true',
          ENABLE_PAID_SARVAM: 'false',
          ENABLE_PUBLIC_RETRIEVAL: 'false',
          STORE_MODE: 'memory',
          ALLOW_DEMO_IN_START: 'true',
          APP_ORIGIN: simOrigin,
          PRACTICE_PORTAL_ORIGIN: 'http://127.0.0.1:3200',
          SESSION_SECRET: 'mv3-live-extension-e2e-test-secret-minimum-32-chars!!',
        },
        stdio: 'ignore',
      },
    );

    let ready = false;
    for (let i = 0; i < 60; i++) {
      try {
        const r = await fetch(`${simOrigin}/api/v1/session`);
        if (r.ok) {
          const j = (await r.json()) as {
            deploymentPolicy?: string;
            capabilities?: { allowExtensionPairing?: boolean };
          };
          if (j.deploymentPolicy === 'simulation' && j.capabilities?.allowExtensionPairing === true) {
            ready = true;
            break;
          }
        }
      } catch {
        // wait
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    if (!ready) {
      throw new Error(`Simulation server on ${simOrigin} failed readiness check.`);
    }

    // 3. Launch Chromium with the unpacked Manifest V3 extension loaded
    const extPath = path.join(process.cwd(), 'extension');
    profileDir = mkdtempSync(path.join(tmpdir(), 'navi-mv3-chromium-'));
    extContext = await chromium.launchPersistentContext(profileDir, {
      channel: 'chromium',
      headless: true,
      args: [
        '--headless=new',
        `--disable-extensions-except=${extPath}`,
        `--load-extension=${extPath}`,
      ],
    });

    let [sw] = extContext.serviceWorkers();
    if (!sw) {
      sw = await extContext.waitForEvent('serviceworker', { timeout: 15_000 });
    }
    extensionId = new URL(sw.url()).host;
    expect(extensionId).toMatch(/^[a-p]{32}$/);
  });

  test.afterAll(async () => {
    try {
      await extContext?.close();
    } catch {
      // ignore
    }
    if (profileDir) {
      rmSync(profileDir, { recursive: true, force: true });
    }
    await practicePortal?.close();
    await terminateProcessGroup(simServerProc, simPort);
    simServerProc = null;
  });

  test('proves live tab pairing, capability change, sign-in pause, automatic step transitions without clicking Next in Navi, user-edit preservation, protected-input zero-capture, wrong-tab/version rejection, Stop helping across reloads, canceled vs lost-response practice receipt, and session expiry cleanup', async () => {
    const ctx = extContext!;
    const sentPayloadsToNavi: string[] = [];
    ctx.on('request', (req) => {
      if (req.url().startsWith(simOrigin) && req.postData()) {
        sentPayloadsToNavi.push(req.postData()!);
      }
    });

    // 1. Open Navi AI conversation in simulation mode & check "What all can you do?" BEFORE pairing
    const naviPage = await ctx.newPage();
    await naviPage.setViewportSize({ width: 1280, height: 860 });
    await naviPage.goto(`${simOrigin}/`);

    const sendChat = async (text: string) => {
      await naviPage.locator('textarea.composer-textarea').fill(text);
      await naviPage.locator('button.composer-send-btn').click();
    };
    const latestAnswer = naviPage.locator('.turn-assistant').last();

    await sendChat('What all can you do?');
    await expect(latestAnswer).toContainText('connect the practice tab');

    // 2. Click "Connect this tab" in Navi AI -> creates short-lived pairing grant (0 writes)
    await naviPage.getByTestId('connect-this-tab-btn').click();
    const nonceCodeEl = naviPage.getByTestId('pairing-nonce-code');
    await expect(nonceCodeEl).toBeVisible();
    const nonce = (await nonceCodeEl.textContent())!.trim();
    expect(nonce).toMatch(/^pair_[a-f0-9]{32}$/);

    // 3. Open the controlled River Library practice portal on Sign-In screen
    const portalPage = await ctx.newPage();
    await portalPage.setViewportSize({ width: 960, height: 820 });
    await portalPage.goto('http://127.0.0.1:3200/river-library/signin');
    await expect(portalPage.locator('h1')).toContainText('Practice Sign-In');

    // Resolve portalPage's Chrome tab.id via service worker so sidepanel binds explicitly to portalPage
    const sw = ctx.serviceWorkers()[0]!;
    const portalTabId = await sw.evaluate(async () => {
      const cr = (globalThis as unknown as {
        chrome: { tabs: { query: (q: Record<string, never>) => Promise<Array<{ id?: number; url?: string }>> } };
      }).chrome;
      const tabs = await cr.tabs.query({});
      const found = tabs.find((t) => t.url && t.url.startsWith('http://127.0.0.1:3200/'));
      return found?.id ?? null;
    });
    expect(portalTabId).not.toBeNull();

    // 4. Open real MV3 extension side panel UI and click "Connect this tab"
    const sidePanelPage = await ctx.newPage();
    await sidePanelPage.setViewportSize({ width: 420, height: 820 });
    await sidePanelPage.goto(
      `chrome-extension://${extensionId}/sidepanel.html?appOrigin=${encodeURIComponent(simOrigin)}&nonce=${encodeURIComponent(nonce)}&tabId=${portalTabId}`,
    );
    await sidePanelPage.locator('#connect-tab-btn').click();
    await expect(sidePanelPage.locator('#tab-status-text')).toContainText('Paused on Practice Sign-In');

    // Verify Navi AI main conversation automatically shows Sign-In pause!
    await expect(naviPage.getByTestId('live-observed-heading')).toContainText('Paused on Sign-In');
    await expect(naviPage.getByTestId('live-observed-instruction')).toContainText(
      'never inspects login or password inputs',
    );

    // 5. Typed "What all can you do?" AFTER pairing reflects live connected tab capabilities
    await sendChat('What all can you do?');
    await expect(latestAnswer).toContainText('Your controlled practice tab is connected');

    // 6. User signs in on portalPage -> Navi AI AUTOMATICALLY detects Step 1 with ZERO clicks in Navi!
    await portalPage.locator('#practice-signin-btn').click();
    await expect(portalPage.locator('h1')).toContainText('Step 1 of 2');
    await expect(naviPage.getByTestId('live-observed-heading')).toContainText('Connected · Step 1 of 2');
    await expect(sidePanelPage.locator('#tab-status-text')).toContainText('Step 1 of 2');

    // 7. Trigger validation error on portalPage -> Navi AI AUTOMATICALLY shows specific branch instruction!
    await portalPage.locator('#continue-step2-btn').click();
    await expect(portalPage.locator('#validation-error')).toBeVisible();
    await expect(naviPage.getByTestId('live-observed-instruction')).toContainText(
      'Validation fix on Step 1: Select a Branch preference',
    );

    // 8. Preview fields in MV3 side panel, then user EDITS a field on portalPage while preview is open!
    await sidePanelPage.locator('#pair-variant').selectOption('replacement_card');
    await sidePanelPage.locator('#pair-branch').selectOption('central_river');
    await sidePanelPage.locator('#preview-fields-btn').click();
    await expect(sidePanelPage.locator('#result-text')).toContainText('Preview approved');

    // User directly edits #branch-preference to 'north_dock' while preview is open
    await portalPage.locator('#branch-preference').selectOption('north_dock');
    await expect(naviPage.getByTestId('live-observed-instruction')).toContainText(
      'Your manual edit on branchPreference is preserved',
    );

    // Attempting Fill without refreshing preview MUST fail closed and preserve user's 'north_dock' edit!
    await sidePanelPage.locator('#approve-fill-btn').click();
    await expect(sidePanelPage.locator('#result-text')).toContainText('Preview fields');
    await expect(portalPage.locator('#branch-preference')).toHaveValue('north_dock');

    // Re-preview and click Fill reviewed fields -> fills applicationType='replacement_card' while preserving user's 'north_dock' edit!
    await sidePanelPage.locator('#preview-fields-btn').click();
    await expect(sidePanelPage.locator('#result-text')).toContainText('Preview approved');
    await sidePanelPage.locator('#approve-fill-btn').click();
    await expect(sidePanelPage.locator('#result-text')).toContainText('Filled 1 approved field(s). Preserved 1 existing user edit(s).');
    await expect(portalPage.locator('#application-type')).toHaveValue('replacement_card');
    await expect(portalPage.locator('#branch-preference')).toHaveValue('north_dock');

    // 9. User clicks "Continue to Step 2" on portalPage -> Navi AI AUTOMATICALLY updates to Step 2 protected pause without clicking Next in Navi!
    await portalPage.locator('#continue-step2-btn').click();
    await expect(portalPage.locator('h1')).toContainText('Step 2 of 2');
    await expect(naviPage.getByTestId('live-observed-heading')).toContainText('Step 2 of 2');
    await expect(naviPage.getByTestId('live-observed-instruction')).toContainText(
      'Navi captures zero values from these controls',
    );

    // Enter a secret OTP sentinel on Step 2 and verify ZERO capture in any request to Navi!
    const secretSentinel = 'SECRET-OTP-9482-NEVER-CAPTURE';
    await portalPage.locator('#identity-token').fill(secretSentinel);
    await portalPage.locator('#applicant-declaration').check();
    await new Promise((r) => setTimeout(r, 400));
    expect(sentPayloadsToNavi.some((body) => body.includes(secretSentinel))).toBe(false);
    expect(sentPayloadsToNavi.some((body) => body.includes('north_dock') && body.includes('report_cues'))).toBe(
      false,
    );

    // 10. Second tab cannot take over the bound pairing silently
    const secondPortalTab = await ctx.newPage();
    await secondPortalTab.goto('http://127.0.0.1:3200/river-library/apply?step=1');
    const secondTabId = await sw.evaluate(async (firstId) => {
      const cr = (globalThis as unknown as {
        chrome: { tabs: { query: (q: Record<string, never>) => Promise<Array<{ id?: number; url?: string }>> } };
      }).chrome;
      const tabs = await cr.tabs.query({});
      const other = tabs.find(
        (t) => t.id !== firstId && t.url && t.url.startsWith('http://127.0.0.1:3200/'),
      );
      return other?.id ?? null;
    }, portalTabId);
    expect(secondTabId).not.toBeNull();

    const wrongTabAttempt = await sidePanelPage.evaluate(
      async ({ origin, pairNonce, tabId }) => {
        const cr = (globalThis as unknown as {
          chrome: {
            runtime: {
              sendMessage: (m: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>;
            };
          };
        }).chrome;
        return cr.runtime.sendMessage({
          type: 'CONNECT_PAIRED_TAB',
          appOrigin: origin,
          nonce: pairNonce,
          explicitTabId: tabId,
        });
      },
      { origin: simOrigin, pairNonce: nonce, tabId: secondTabId! },
    );
    expect(wrongTabAttempt.ok).toBe(false);
    expect(wrongTabAttempt.error).toBe('WRONG_TAB_BOUND');
    await secondPortalTab.close();

    // 11. Unknown formVersion=99 stops automated operation and explains fallback
    await portalPage.goto('http://127.0.0.1:3200/river-library/apply?step=1&formVersion=99');
    await expect(naviPage.getByTestId('live-observed-instruction')).toContainText('expected v3');

    // 12. Stop helping revokes access permanently across reloads and updates "What all can you do?"
    await sidePanelPage.locator('#revoke-btn').click();
    await expect(sidePanelPage.locator('#tab-status-text')).toContainText('Stopped helping');
    await portalPage.reload();
    await sidePanelPage.reload();
    await sidePanelPage.locator('#navi-app-origin').fill(simOrigin);
    await sidePanelPage.locator('#pairing-nonce-input').fill(nonce);
    await sidePanelPage.locator('#connect-tab-btn').click();
    await expect(sidePanelPage.locator('#result-text')).toContainText('stopped');

    await expect(naviPage.getByTestId('connect-this-tab-btn')).toBeVisible();
    await sendChat('What all can you do?');
    await expect(latestAnswer).not.toContainText('Your controlled practice tab is connected');

    // 13. Canceled review (0 writes), changed payload rejection, and double-click / lost-response status recovery
    const getLedger = async () =>
      (await (
        await fetch('http://127.0.0.1:3200/river-library/status?operationId=probe')
      ).json()) as { ledgerSize: number; totalWriteRequestsReceived: number };

    const initialLedger = await getLedger();
    expect(initialLedger.totalWriteRequestsReceived).toBe(0);

    // Open review -> Cancel -> 0 writes!
    await naviPage.getByTestId('open-practice-review-btn').click();
    await expect(naviPage.getByTestId('practice-review-card')).toContainText('River Public Library Board');
    await naviPage.getByTestId('cancel-practice-review-btn').click();
    await expect(naviPage.getByTestId('practice-action-notice')).toContainText('0 writes');
    expect((await getLedger()).totalWriteRequestsReceived).toBe(0);

    // Open review -> mutate Branch preference after preview -> old approval rejected with 0 writes!
    await naviPage.getByTestId('open-practice-review-btn').click();
    await expect(naviPage.getByTestId('practice-review-card')).toBeVisible();
    await naviPage.getByTestId('practice-select-branch').selectOption('east_garden');
    await naviPage.getByTestId('confirm-practice-submit-ui-btn').click();
    await expect(naviPage.getByTestId('practice-action-notice')).toContainText(
      'Field values changed after preview',
    );
    expect((await getLedger()).totalWriteRequestsReceived).toBe(0);

    // Fresh review with simulated lost response -> 1 ledger entry -> Check status recovers exact PRACTICE-RL-... receipt!
    await naviPage.getByTestId('edit-practice-review-btn').click();
    await naviPage.getByTestId('simulate-lost-response-checkbox').check();
    await naviPage.getByTestId('open-practice-review-btn').click();
    await naviPage.getByTestId('confirm-practice-submit-ui-btn').click();

    await expect(naviPage.getByTestId('practice-outcome-box')).toContainText(
      'couldn’t confirm receipt',
    );
    const afterTimeoutLedger = await getLedger();
    expect(afterTimeoutLedger.ledgerSize).toBe(1);
    expect(afterTimeoutLedger.totalWriteRequestsReceived).toBe(1);

    await naviPage.getByTestId('check-practice-receipt-btn').click();
    await expect(naviPage.getByTestId('practice-outcome-box')).toContainText('Practice Receipt: PRACTICE-RL-');
    expect((await getLedger()).totalWriteRequestsReceived).toBe(1);

    // 14. Old taskRevision invalidation + session clear/expiry while portal is open revokes active pairing
    await naviPage.getByTestId('connect-this-tab-btn').click();
    const staleRevisionNonce = (await naviPage.getByTestId('pairing-nonce-code').textContent())!.trim();
    // Changing task in Navi ("I want to apply for a fresh passport") advances taskRevision!
    await sendChat('I want to apply for a fresh passport');
    await expect(latestAnswer).toContainText('Passport');
    const staleRevisionProbe = await fetch(`${simOrigin}/api/v1/portal/extension`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'connect_tab',
        nonce: staleRevisionNonce,
        tabId: portalTabId,
        tabOrigin: 'http://127.0.0.1:3200',
        cues: {
          screenId: 'step_1',
          formVersion: '3',
          publicErrorCode: null,
          pausedReason: null,
          dirtyFieldKeys: [],
        },
      }),
    });
    expect(staleRevisionProbe.status).toBe(409);
    const staleRevisionBody = (await staleRevisionProbe.json()) as { code?: string };
    expect(staleRevisionBody.code).toBe('DRAFT_REVISION_CHANGED');
    await expect(naviPage.getByTestId('live-observed-instruction')).toContainText(
      'Stopped helper because your conversation revision changed',
    );

    // Connect a fresh pairing, then clear session -> server immediately rejects pairing with 401
    await naviPage.getByTestId('stop-helping-btn').click();
    await naviPage.getByTestId('connect-this-tab-btn').click();
    const ephemeralNonce = (await naviPage.getByTestId('pairing-nonce-code').textContent())!.trim();
    await naviPage.locator('details.overflow-menu-details summary').click();
    await naviPage.getByRole('menuitem', { name: 'Clear conversation' }).click();
    await naviPage.getByRole('dialog').getByRole('button', { name: 'Clear case' }).click();
    await expect(naviPage.locator('.turn-assistant')).toHaveCount(0);

    // Verify server immediately rejects the expired/cleared session's pairing nonce!
    const postExpiryProbe = await fetch(`${simOrigin}/api/v1/portal/extension`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'connect_tab',
        nonce: ephemeralNonce,
        tabId: portalTabId,
        tabOrigin: 'http://127.0.0.1:3200',
        cues: {
          screenId: 'step_1',
          formVersion: '3',
          publicErrorCode: null,
          pausedReason: null,
          dirtyFieldKeys: [],
        },
      }),
    });
    expect(postExpiryProbe.status).toBe(401);
  });
});
