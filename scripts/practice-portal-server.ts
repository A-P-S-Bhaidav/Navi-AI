import http from 'node:http';
import { URL } from 'node:url';

/**
 * Standalone Local Fictional Two-Page River Library Practice Portal Server (NAVI-UPGRADE.md Section 9.2–9.4).
 * Runs on a distinct origin (default http://127.0.0.1:3200) completely separate from Navi AI (127.0.0.1:3000).
 * Visibly fictional: zero government branding, zero real credentials, zero real submissions.
 */

interface PracticePortalSubmission {
  operationId: string;
  receiptCode: string;
  applicationType: string;
  branchPreference: string;
  attachmentName: string;
}

export function createPracticePortalServer() {
  const submissions = new Map<string, PracticePortalSubmission>();
  let totalWriteRequestsReceived = 0;

  const renderPageHtml = (title: string, bodyHtml: string) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title} | River Library Fictional Practice Portal</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #F8F7F2; color: #101010; margin: 0; padding: 24px; line-height: 1.5; }
    .banner { background: #101010; color: #FFDA20; padding: 10px 16px; font-weight: 700; font-size: 13px; letter-spacing: 0.04em; text-transform: uppercase; margin-bottom: 24px; }
    main { max-width: 640px; margin: 0 auto; background: #FFFFFF; border: 2px solid #101010; padding: 24px; }
    h1 { font-size: 22px; margin-top: 0; }
    .field { margin-bottom: 18px; }
    label { display: block; font-weight: 600; margin-bottom: 6px; }
    select, input[type="text"], input[type="file"] { width: 100%; max-width: 420px; padding: 10px; border: 1.5px solid #101010; font-size: 15px; background: #FFFFFF; color: #101010; }
    .btn { background: #FFDA20; color: #101010; border: 2px solid #101010; padding: 10px 18px; font-weight: 700; font-size: 15px; cursor: pointer; text-decoration: none; display: inline-block; }
    .btn-secondary { background: #F8F7F2; color: #101010; border: 1.5px solid #101010; padding: 10px 16px; font-weight: 600; margin-right: 10px; text-decoration: none; display: inline-block; }
    .error-box { border: 2px solid #8B0000; background: #FFF5F5; color: #5A0000; padding: 12px; margin-bottom: 16px; font-weight: 600; }
    .preview-card { border: 1.5px solid #101010; background: #F8F7F2; padding: 14px; margin: 18px 0; font-size: 14px; }
    .note { font-size: 13px; color: #333333; }
  </style>
</head>
<body>
  <div class="banner" role="region" aria-label="Fictional simulator notice">
    FICTIONAL PRACTICE PORTAL (127.0.0.1:3200) — NO REAL AUTHORITY, CREDENTIALS, OR SUBMISSION
  </div>
  <main>
    ${bodyHtml}
  </main>
</body>
</html>`;

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1:3200');
    const pathname = reqUrl.pathname;

    // B01: Simulated sign-in page controlled solely by the user
    if (pathname === '/' || pathname === '/river-library/signin') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        renderPageHtml(
          'Practice Sign-In',
          `
          <h1>River Public Library — Practice Sign-In</h1>
          <p class="note">This is a credential-free simulated sign-in screen. Do not enter real passwords anywhere.</p>
          <form method="GET" action="/river-library/apply" data-navi-signin-page="true">
            <input type="hidden" name="step" value="1" />
            <button type="submit" class="btn" id="practice-signin-btn">Practice sign-in</button>
          </form>
          `,
        ),
      );
      return;
    }

    // Two-page practice application form (/river-library/apply?step=1 or step=2)
    if (pathname === '/river-library/apply' && req.method === 'GET') {
      const step = reqUrl.searchParams.get('step') === '2' ? 2 : 1;
      const formVersion = reqUrl.searchParams.get('formVersion') ?? '3';
      const duplicateLabelTest = reqUrl.searchParams.get('duplicateLabel') === '1';
      const validationError = reqUrl.searchParams.get('error');
      const prefillBranch = reqUrl.searchParams.get('prefillBranch') ?? '';

      if (step === 1) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          renderPageHtml(
            'Step 1: Membership & Branch',
            `
            <h1>River Library Membership (Practice) — Step 1 of 2</h1>
            ${validationError ? `<div class="error-box" id="validation-error" data-navi-error-code="branch_required" role="alert">Validation error: Please select a valid Branch preference before continuing.</div>` : ''}
            <form id="river-library-form" method="GET" action="/river-library/apply" data-navi-form-version="${formVersion}" data-navi-step="1">
              <input type="hidden" name="step" value="2" />
              <div class="field">
                <label for="application-type">Application type</label>
                <select id="application-type" name="applicationType" data-navi-field="applicationType">
                  <option value="">-- Select application type --</option>
                  <option value="adult_new">New adult membership</option>
                  <option value="renewal_unchanged">Renewal (unchanged details)</option>
                  <option value="replacement_card">Replacement library card</option>
                </select>
              </div>
              <div class="field">
                <label for="branch-preference">Branch preference</label>
                <select id="branch-preference" name="branchPreference" data-navi-field="branchPreference">
                  <option value="">-- Select branch --</option>
                  <option value="central_river" ${prefillBranch === 'central_river' ? 'selected' : ''}>Central River Branch</option>
                  <option value="north_dock" ${prefillBranch === 'north_dock' ? 'selected' : ''}>North Dock Branch</option>
                  <option value="east_garden" ${prefillBranch === 'east_garden' ? 'selected' : ''}>East Garden Branch</option>
                </select>
              </div>
              ${
                duplicateLabelTest
                  ? `<div class="field"><label for="branch-preference-2">Branch preference</label><input type="text" id="branch-preference-2" /></div>`
                  : ''
              }
              <button type="submit" class="btn" id="continue-step2-btn">Continue to Step 2</button>
            </form>
            `,
          ),
        );
        return;
      }

      const appType = reqUrl.searchParams.get('applicationType') ?? 'adult_new';
      const branch = reqUrl.searchParams.get('branchPreference') ?? '';
      if (!branch) {
        res.writeHead(302, { Location: '/river-library/apply?step=1&error=branch_required' });
        res.end();
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        renderPageHtml(
          'Step 2: Attachments, User Declaration & Practice Preview',
          `
          <h1>River Library Membership (Practice) — Step 2 of 2</h1>
          <form id="river-library-step2-form" method="POST" action="/river-library/submit" data-navi-form-version="${formVersion}" data-navi-step="2">
            <input type="hidden" name="applicationType" value="${appType}" />
            <input type="hidden" name="branchPreference" value="${branch}" />
            <input type="hidden" name="operationId" id="operation-id" value="op_practice_${Date.now()}" />

            <div class="field">
              <label for="manual-proof-file">Supporting proof attachment (Select file yourself)</label>
              <input type="file" id="manual-proof-file" name="attachmentName" data-navi-protected="attachment" accept=".pdf,.png,.jpg" />
              <p class="note">Navi AI tells you which reviewed document kind applies; you select the file yourself.</p>
            </div>

            <div class="field">
              <label for="identity-token">Identity token / OTP (Practice — complete yourself)</label>
              <input type="text" id="identity-token" name="identityToken" data-navi-protected="otp_or_token" placeholder="Enter practice code yourself (e.g. 0000)" autocomplete="off" />
            </div>

            <div class="field">
              <label for="applicant-declaration">
                <input type="checkbox" id="applicant-declaration" name="declaration" data-navi-protected="declaration" value="accepted" required />
                Declaration: I confirm this fictional practice entry myself
              </label>
            </div>

            <div class="preview-card" id="three-line-receipt-preview">
              <div><strong>1. Fictional service:</strong> River Public Library Board (Practice Simulator)</div>
              <div><strong>2. Reviewed fields &amp; attachment:</strong> Application type=${appType}, Branch=${branch}, Manual attachment picker</div>
              <div><strong>3. Draft version:</strong> Confirmed local session draft</div>
            </div>

            <a href="/river-library/apply?step=1" class="btn-secondary">Change draft / ड्राफ़्ट बदलें</a>
            <button type="submit" class="btn" id="confirm-practice-submit-btn">
              Confirm practice submission / अभ्यास सबमिशन की पुष्टि करें
            </button>
          </form>
          `,
        ),
      );
      return;
    }

    if (pathname === '/river-library/submit' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        const params = new URLSearchParams(raw);
        const opId = params.get('operationId') || 'op_default';
        totalWriteRequestsReceived += 1;
        let rec = submissions.get(opId);
        if (!rec) {
          rec = {
            operationId: opId,
            receiptCode: `PRACTICE-RL-${opId.slice(-6).toUpperCase()}`,
            applicationType: params.get('applicationType') ?? 'adult_new',
            branchPreference: params.get('branchPreference') ?? 'central_river',
            attachmentName: params.get('attachmentName') || '(manual attachment)',
          };
          submissions.set(opId, rec);
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          renderPageHtml(
            'Practice Receipt',
            `
            <h1>Fictional Practice Submission Receipt</h1>
            <div class="preview-card" id="practice-receipt-box" data-navi-screen="practice_receipt">
              <div><strong>Practice Receipt ID:</strong> ${rec.receiptCode}</div>
              <div><strong>Application type:</strong> ${rec.applicationType}</div>
              <div><strong>Branch preference:</strong> ${rec.branchPreference}</div>
              <div><strong>Notice:</strong> Visibly simulated practice receipt — no real authority or submission exists.</div>
            </div>
            <a href="/river-library/signin" class="btn-secondary">Return to practice start</a>
            `,
          ),
        );
      });
      return;
    }

    if (pathname === '/river-library/status' && req.method === 'GET') {
      const opId = reqUrl.searchParams.get('operationId') ?? '';
      const rec = submissions.get(opId) ?? null;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          found: Boolean(rec),
          receipt: rec,
          ledgerSize: submissions.size,
          totalWriteRequestsReceived,
        }),
      );
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found on fictional practice portal.');
  });

  return server;
}

export function startPracticePortalServer(port = 3200): Promise<{
  server: http.Server;
  origin: string;
  close: () => Promise<void>;
}> {
  const server = createPracticePortalServer();
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;
      resolve({
        server,
        origin: `http://127.0.0.1:${actualPort}`,
        close: () =>
          new Promise<void>((resClose) => {
            server.close(() => resClose());
          }),
      });
    });
  });
}

if (process.argv[1]?.endsWith('practice-portal-server.ts')) {
  const port = Number.parseInt(process.env.PRACTICE_PORTAL_PORT ?? '3200', 10);
  startPracticePortalServer(port).then(({ origin }) => {
    console.log(`River Library Fictional Practice Portal listening on ${origin}/river-library/signin`);
  });
}
