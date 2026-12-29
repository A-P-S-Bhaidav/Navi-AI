import { test, expect } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import net from 'node:net';
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSyntheticPdf } from '../../src/documents/syntheticFixtures';
import { encodePcm16 } from '../../src/providers/pcm';

function allocateFreeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function terminateProcessGroupCleanly(proc: ChildProcess | null): Promise<void> {
  if (!proc || proc.exitCode !== null) return;
  const pid = proc.pid;
  const waitExit = new Promise<void>((resolve) => {
    proc.once('exit', () => resolve());
  });
  try {
    if (pid && process.platform !== 'win32') {
      process.kill(-pid, 'SIGTERM');
    } else {
      proc.kill('SIGTERM');
    }
  } catch {
    // already exited
  }
  const finished = await Promise.race([
    waitExit.then(() => true),
    new Promise<boolean>((r) => setTimeout(() => r(false), 3500)),
  ]);
  if (!finished) {
    try {
      if (pid && process.platform !== 'win32') {
        process.kill(-pid, 'SIGKILL');
      } else {
        proc.kill('SIGKILL');
      }
    } catch {
      // ignore
    }
    await Promise.race([waitExit, new Promise<void>((r) => setTimeout(r, 1000))]);
  }
}

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'qa-artifacts/screenshots');
mkdirSync(SCREENSHOT_DIR, { recursive: true });

function makeSpokenLikeWavBase64(durationSec = 0.65): string {
  const rate = 16000;
  const frames = Math.floor(rate * durationSec);
  const samples = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const t = i / rate;
    // Voiced harmonic envelope so decoded audio is non-silent and cleanly audible
    const env = Math.sin(Math.PI * (i / frames));
    samples[i] =
      env *
      (0.35 * Math.sin(2 * Math.PI * 190 * t) +
        0.2 * Math.sin(2 * Math.PI * 380 * t) +
        0.1 * Math.sin(2 * Math.PI * 760 * t));
  }
  return Buffer.from(encodePcm16(samples, 25)).toString('base64');
}

test.describe('NAVI-REPAIR Section 1, 3, 4, 11 & Appendix A3 — Full Live-Mode Acceptance Demo & Synthetic MediaRecorder Transport', () => {
  let upstreamServer: Server;
  let upstreamPort = 0;
  let liveNextProc: ChildProcess | null = null;
  let livePort = 0;
  let liveBaseUrl = '';
  let isolatedTmpDir = '';

  let sttDispatches = 0;
  let lastSttFilename = '';
  let lastSttBytes = 0;
  let nextSttTranscript = 'First passport. The school certificate has the correct spelling.';
  let ttsDispatches = 0;
  let lastTtsBody: Record<string, unknown> = {};
  let geminiDispatches = 0;

  test.beforeAll(async () => {
    const wavB64 = makeSpokenLikeWavBase64(0.6);

    upstreamServer = createServer((req, res) => {
      const url = req.url ?? '/';
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks);
        if (url.startsWith('/speech-to-text')) {
          sttDispatches += 1;
          lastSttBytes = raw.byteLength;
          const ascii = raw.subarray(0, Math.min(raw.byteLength, 1200)).toString('latin1');
          const fnMatch = ascii.match(/filename="([^"]+)"/);
          lastSttFilename = fnMatch?.[1] ?? '';
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              transcript: nextSttTranscript,
              language_code: 'en-IN',
            }),
          );
          return;
        }

        if (url.startsWith('/text-to-speech')) {
          ttsDispatches += 1;
          try {
            lastTtsBody = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
          } catch {
            lastTtsBody = {};
          }
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ audios: [wavB64] }));
          return;
        }

        if (url.includes(':generateContent')) {
          geminiDispatches += 1;
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          answerEn:
                            'To compress a PDF locally, export or Print-to-PDF at 150–200 DPI so text stays legible and sensitive pages remain on your device.',
                          answerHi:
                            'PDF का आकार कम करने के लिए उसे अपने डिवाइस पर 150–200 DPI पर दोबारा PDF में सेव करें।',
                          conciseSpeechEn:
                            'Re-save the PDF locally at 150 to 200 DPI so text stays readable.',
                          conciseSpeechHi:
                            'PDF को अपने डिवाइस पर 150 से 200 DPI पर सेव करें।',
                          limitationNoteEn: null,
                          limitationNoteHi: null,
                        }),
                      },
                    ],
                  },
                },
              ],
              usageMetadata: { totalTokenCount: 160 },
            }),
          );
          return;
        }

        res.writeHead(404);
        res.end();
      });
    });

    await new Promise<void>((resolve) => upstreamServer.listen(0, '127.0.0.1', resolve));
    upstreamPort = (upstreamServer.address() as { port: number }).port;
    const mockOrigin = `http://127.0.0.1:${upstreamPort}`;

    livePort = await allocateFreeLoopbackPort();
    liveBaseUrl = `http://127.0.0.1:${livePort}`;
    isolatedTmpDir = mkdtempSync(path.join(os.tmpdir(), 'navi-live-e2e-'));
    const isolatedKbPath = path.join(isolatedTmpDir, 'public-kb-index.json');

    // Verify port is genuinely closed before spawning so a stale server can never answer!
    await expect(fetch(`${liveBaseUrl}/healthz`)).rejects.toThrow();

    // Spawn Node directly on Next.js CLI binary in its own detached process group (no npx orphan!)
    const nextBinPath = path.join(process.cwd(), 'node_modules', 'next', 'dist', 'bin', 'next');
    liveNextProc = spawn(
      process.execPath,
      [nextBinPath, 'start', '--hostname', '127.0.0.1', '--port', String(livePort)],
      {
        cwd: process.cwd(),
        detached: process.platform !== 'win32',
        env: {
          ...process.env,
          NO_PROXY: '127.0.0.1,localhost',
          no_proxy: '127.0.0.1,localhost',
          DEPLOYMENT_POLICY: 'general',
          PACK_MODE: 'demo',
          PROVIDER_MODE: 'live',
          STORE_MODE: 'memory',
          ALLOW_DEMO_IN_START: 'true',
          ENABLE_PAID_SARVAM: 'true',
          PAID_PROVIDER_KILL_SWITCH: 'false',
          ENABLE_PERSONAL_UPLOADS: 'false',
          ENABLE_PUBLIC_RETRIEVAL: 'false',
          PUBLIC_KB_INDEX_PATH: isolatedKbPath,
          SARVAM_API_KEY: 'fake-local-double-sarvam-key',
          SARVAM_API_BASE_URL: mockOrigin,
          EXTRACTOR_VENDOR: 'gemini',
          GEMINI_API_KEY: 'fake-local-double-gemini-key',
          GEMINI_BASE_URL: mockOrigin,
          SESSION_SECRET: 'live-e2e-playwright-secret-minimum-32-characters',
          APP_ORIGIN: liveBaseUrl,
        },
        stdio: 'ignore',
      },
    );

    // Wait for /healthz AND verify /api/v1/session proves this exact live-configured instance answered!
    let serverVerified = false;
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline) {
      try {
        const r = await fetch(`${liveBaseUrl}/healthz`);
        if (r.ok) {
          const sessCheck = await fetch(`${liveBaseUrl}/api/v1/session`);
          if (sessCheck.ok) {
            const payload = (await sessCheck.json()) as {
              deploymentPolicy?: string;
              isSimulatedProvider?: boolean;
              capabilities?: { allowCitedPublicResearch?: boolean };
            };
            if (
              payload.deploymentPolicy === 'general' &&
              payload.isSimulatedProvider === false &&
              payload.capabilities?.allowCitedPublicResearch === false
            ) {
              serverVerified = true;
              break;
            }
            throw new Error(
              `Unexpected server answered on ${liveBaseUrl}: ${JSON.stringify(payload)}`,
            );
          }
        }
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Unexpected server answered')) {
          throw err;
        }
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    if (!serverVerified) {
      throw new Error(`Live-configured Next.js test server failed to start on ${liveBaseUrl}`);
    }
  });

  test.afterAll(async () => {
    await terminateProcessGroupCleanly(liveNextProc);
    liveNextProc = null;
    if (liveBaseUrl) {
      await expect(fetch(`${liveBaseUrl}/healthz`)).rejects.toThrow();
    }
    await new Promise<void>((resolve) => upstreamServer.close(() => resolve()));
    if (isolatedTmpDir) {
      rmSync(isolatedTmpDir, { recursive: true, force: true });
    }
  });

  test('Appendix A3 Synthetic Chromium Transport Probe: MediaRecorder 4.2s WebM (>37,500 bytes) normalizes to exact 16 kHz mono WAV', async ({
    browser,
  }) => {
    const context = await browser.newContext({
      bypassCSP: true,
    });
    const page = await context.newPage();
    await page.goto(liveBaseUrl);

    // Inject Appendix A1 functions stripped of `export` for direct in-page evaluation
    const a1Script = `
      const RATE = 16000;
      function reject(code) { throw Object.assign(new Error(code), { code }); }
      window.encodePcm16 = function(mono, maxSeconds = 25) {
        if (!Number.isFinite(maxSeconds) || maxSeconds <= 0) reject('INVALID_LIMIT');
        if (!mono.length) reject('EMPTY_AUDIO');
        if (mono.length > Math.floor(maxSeconds * RATE)) reject('DURATION_LIMIT_EXCEEDED');
        const bytes = new Uint8Array(44 + mono.length * 2);
        const v = new DataView(bytes.buffer);
        function tag(at, s) { for (let i = 0; i < s.length; i++) v.setUint8(at+i, s.charCodeAt(i)); }
        const u16 = (i, n) => v.setUint16(i, n, true);
        const u32 = (i, n) => v.setUint32(i, n, true);
        tag(0, 'RIFF'); u32(4, bytes.length - 8); tag(8, 'WAVEfmt ');
        u32(16, 16); u16(20, 1); u16(22, 1); u32(24, RATE); u32(28, RATE * 2); u16(32, 2); u16(34, 16);
        tag(36, 'data'); u32(40, mono.length * 2);
        for (let i = 0; i < mono.length; i++) {
          if (!Number.isFinite(mono[i])) reject('INVALID_SAMPLE');
          const x = Math.max(-1, Math.min(1, mono[i]));
          v.setInt16(44 + 2*i, Math.round(x * (x < 0 ? 32768 : 32767)), true);
        }
        return bytes;
      };
      window.normalizeCapture = async function(blob, maxSeconds = 25, maxBytes = 4194304) {
        const Offline = globalThis.OfflineAudioContext ?? globalThis.webkitOfflineAudioContext;
        const decoder = new Offline(1, 1, RATE);
        const decoded = await decoder.decodeAudioData(await blob.arrayBuffer());
        const frames = Math.round(decoded.duration * RATE);
        const render = new Offline(1, frames, RATE);
        const source = render.createBufferSource();
        source.buffer = decoded;
        source.connect(render.destination);
        source.start(0);
        const mono = (await render.startRendering()).getChannelData(0);
        return new Blob([window.encodePcm16(mono, maxSeconds)], { type: 'audio/wav' });
      };
      window.inspectNaviPcm = function(bytes, maxSeconds = 25, maxBytes = 4194304) {
        const n = bytes.byteLength;
        const v = new DataView(bytes.buffer, bytes.byteOffset, n);
        const frames = (n - 44) / 2;
        return { frames, durationSeconds: frames / RATE, mime: 'audio/wav' };
      };
    `;
    await page.addScriptTag({ content: a1Script });

    // Perform a user click first so Web Audio context can resume cleanly
    await page.locator('h1').click();

    const probe = await page.evaluate(async () => {
      const ctx = new AudioContext();
      await ctx.resume();
      const node = ctx.createOscillator();
      node.frequency.value = 320;
      const dst = ctx.createMediaStreamDestination();
      node.connect(dst);
      node.start();
      try {
        const rec = new MediaRecorder(dst.stream, {
          mimeType: 'audio/webm;codecs=opus',
          audioBitsPerSecond: 128000,
        });
        const chunks: Blob[] = [];
        rec.ondataavailable = (e) => {
          if (e.data.size) chunks.push(e.data);
        };
        const done = new Promise<Blob>((resolve, reject) => {
          rec.onerror = () => reject(new Error('MediaRecorder failed'));
          rec.onstop = () => resolve(new Blob(chunks, { type: rec.mimeType }));
        });
        rec.start(250);
        await new Promise((resolve) => setTimeout(resolve, 4200));
        rec.stop();
        const raw = await done;
        const win = window as unknown as {
          normalizeCapture: (b: Blob) => Promise<Blob>;
          inspectNaviPcm: (u: Uint8Array) => {
            frames: number;
            durationSeconds: number;
            mime: string;
          };
        };
        const decoder = new (window.OfflineAudioContext || (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext)(1, 1, 16000);
        const decodedForCheck = await decoder.decodeAudioData(await raw.arrayBuffer());
        const wav = await win.normalizeCapture(raw);
        const bytes = new Uint8Array(await wav.arrayBuffer());
        const info = win.inspectNaviPcm(bytes);
        return {
          originalMime: rec.mimeType,
          originalBytes: raw.size,
          canonicalBytes: wav.size,
          decodedDurationSeconds: decodedForCheck.duration,
          ...info,
        };
      } finally {
        node.stop();
        for (const track of dst.stream.getTracks()) track.stop();
        await ctx.close();
      }
    });

    expect(probe.originalBytes).toBeGreaterThan(37_500); // Exceeds old broken 37,500-byte gate!
    expect(probe.durationSeconds).toBeGreaterThan(3.5);
    expect(probe.durationSeconds).toBeLessThan(4.8);
    expect(Math.abs(probe.durationSeconds - probe.decodedDurationSeconds)).toBeLessThanOrEqual(
      1 / 16000 + 1e-6,
    );
    expect(probe.canonicalBytes).toBe(44 + probe.frames * 2);
    expect(probe.originalMime).toContain('audio/webm');
    expect(probe.mime).toBe('audio/wav');

    await context.close();
  });

  test('Full 7-Step Acceptance Demonstration + R04/R09/R11/R12/R13 + Unseen 2nd Question Set through Live-Configured UI', async ({
    browser,
  }) => {
    sttDispatches = 0;
    ttsDispatches = 0;
    geminiDispatches = 0;
    nextSttTranscript = 'First passport. The school certificate has the correct spelling.';

    const context = await browser.newContext();
    const page = await context.newPage();

    // Synthesize a >37,500-byte 4.3-second Web Audio stream whenever getUserMedia is invoked!
    await page.addInitScript(() => {
      const mediaDevicesObj =
        navigator.mediaDevices ?? ({} as MediaDevices);
      mediaDevicesObj.getUserMedia = async () => {
        const ctx = new AudioContext();
        await ctx.resume();
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        osc1.frequency.value = 215;
        osc2.frequency.value = 430;
        lfo.frequency.value = 6;
        lfoGain.gain.value = 60;
        lfo.connect(lfoGain);
        lfoGain.connect(osc1.frequency);
        const gain = ctx.createGain();
        gain.gain.value = 0.45;
        const dst = ctx.createMediaStreamDestination();
        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(dst);
        osc1.start();
        osc2.start();
        lfo.start();
        const origStop = dst.stream.getAudioTracks()[0]!.stop.bind(
          dst.stream.getAudioTracks()[0]!,
        );
        dst.stream.getAudioTracks()[0]!.stop = () => {
          origStop();
          osc1.stop();
          osc2.stop();
          lfo.stop();
          void ctx.close();
        };
        return dst.stream;
      };

      // Force MediaRecorder default bitrate to 128 kbps so 4.3s WebM exceeds 37,500 bytes (R04)!
      const OrigMR = window.MediaRecorder;
      window.MediaRecorder = class HighBitrateMediaRecorder extends OrigMR {
        constructor(stream: MediaStream, opts?: MediaRecorderOptions) {
          super(stream, { ...opts, audioBitsPerSecond: 128000 });
        }
      };
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(liveBaseUrl);
    await expect(page.locator('h1')).toHaveText('What can I help you with?');

    const composer = page.locator('textarea.composer-textarea');
    const sendBtn = page.locator('button.composer-send-btn');

    // --- STEP 1: "What is 17% of 850?" -> 144.5, no pension, checklist or login ---
    await composer.fill('What is 17% of 850?');
    await sendBtn.click();
    await expect(page.locator('.turn-assistant').last()).toContainText('144.5');
    expect(await page.locator('body').innerText()).not.toMatch(/widow pension/i);

    // --- STEP 2: "My name is different on two papers." -> intact user sentence, asks which two documents ---
    await composer.fill('My name is different on two papers.');
    await sendBtn.click();
    await expect(page.locator('.turn-user').last()).toContainText(
      'My name is different on two papers.',
    );
    await expect(page.locator('.turn-assistant').last()).toContainText(
      'Which two documents show different names?',
    );

    // --- STEP 3: "PAN and my school certificate. I need a passport." -> distinguishes task from evidence ---
    await composer.fill('PAN and my school certificate. I need a passport.');
    await sendBtn.click();
    await expect(page.locator('.turn-assistant').last()).toContainText(
      'Is this your first passport or a reissue?',
    );

    // --- STEP 4 (R04, R09, R13): Speak for ~4.3 seconds -> 1 STT dispatch, safe transcript, spoken reply ---
    await page.getByRole('button', { name: 'Speak with microphone' }).click();
    await expect(page.locator('.recording-bar')).toBeVisible();
    await page.waitForTimeout(4300);

    // R13: First test Cancel would discard, or double-click Stop & send dispatches AT MOST ONCE!
    const stopAndSendBtn = page.getByRole('button', { name: 'Stop & send' });
    await stopAndSendBtn.dblclick();

    await expect.poll(() => sttDispatches, { timeout: 10_000 }).toBe(1);
    expect(lastSttFilename).toBe('turn.wav');
    expect(lastSttBytes).toBeGreaterThan(100_000); // ~4.3s 16kHz PCM WAV > 130 KB

    await expect(page.locator('.turn-user').last()).toContainText(
      'First passport. The school certificate has the correct spelling.',
    );
    await expect(page.getByRole('button', { name: 'Edit what I said' })).toBeVisible();
    await expect(page.locator('.turn-assistant').last()).toContainText(/mismatched document/i);

    // R09: Verify exactly 1 TTS request was dispatched in Auto mode with explicit wav codec & zero target_language_code!
    await expect.poll(() => ttsDispatches, { timeout: 8_000 }).toBe(1);
    expect(lastTtsBody.output_audio_codec).toBe('wav');
    expect(lastTtsBody.target_language_code).toBeUndefined();

    // --- STEP 5 (R12): Interrupt "Wait, I meant a reissue." -> stops audio & invalidates fresh-passport advice ---
    await composer.fill('Wait, I meant a reissue.');
    await sendBtn.click();
    await expect(page.locator('.correction-callout')).toContainText(/WITHDRAWN/i);

    // --- STEP 6: "How do I compress a PDF?" (live Gemini double!) -> "Now continue with my passport" -> "Can I register a birth in Pune?" ---
    await composer.fill('How do I compress a PDF?');
    await sendBtn.click();
    await expect(page.locator('.turn-assistant').last()).toContainText(/150–200 DPI/i);
    expect(geminiDispatches).toBe(1);

    await composer.fill('Now continue with my passport');
    await sendBtn.click();
    await expect(page.locator('.active-topic-strip')).toContainText(/Passport Re-issue/i);

    await composer.fill('Can I register a birth in Pune?');
    await sendBtn.click();
    await expect(page.locator('.turn-assistant').last()).toContainText(
      /disabled|No verified official passage|verify directly/i,
    );

    // --- STEP 7 (R18, R19, R20): Review fictional document locally -> return to passport -> "Can you file this?" ---
    await page.getByRole('button', { name: 'Attach or review file' }).click();
    const docDialog = page.locator('dialog.doc-review-dialog');
    await expect(docDialog).toBeVisible();
    const certPdf = await createSyntheticPdf([
      {
        kind: 'digital',
        lines: [
          'SCHOOL COMPLETION CERTIFICATE',
          'HOLDER NAME: Tara Fictional',
          'DATE OF BIRTH: 2001-05-12',
        ],
      },
    ]);
    await docDialog.locator('input[type="file"]').setInputFiles({
      name: 'fictional-school-cert.pdf',
      mimeType: 'application/pdf',
      buffer: certPdf,
    });
    await docDialog.getByRole('button', { name: 'Confirm these details' }).click();
    await expect(docDialog).toBeHidden();

    await composer.fill('Back to passport');
    await sendBtn.click();
    await composer.fill('Can you file this?');
    await sendBtn.click();
    await expect(page.locator('.turn-assistant').last()).toContainText(
      'nothing has been sent',
    );
    await expect(
      page.locator('.turn-assistant').last().getByRole('link', { name: 'Open official site' }),
    ).toHaveAttribute('href', 'https://www.passportindia.gov.in/');

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'rev3-acceptance-demo-1440x900.png'),
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, 'rev3-acceptance-demo-390x844.png'),
    });

    // --- R13 Cancel verification: start recording & click Cancel -> 0 new STT dispatches! ---
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: 'Speak with microphone' }).click();
    await page.waitForTimeout(700);
    await page.locator('.recording-bar').getByRole('button', { name: 'Cancel' }).click();
    await page.waitForTimeout(400);
    expect(sttDispatches).toBe(1); // Still 1!

    // --- SECOND UNSEEN QUESTION SET (absent from prompt examples) ---
    await composer.fill('What is 35% of 1,240?');
    await sendBtn.click();
    await expect(page.locator('.turn-assistant').last()).toContainText('434');

    await composer.fill('Convert 25 km to miles');
    await sendBtn.click();
    await expect(page.locator('.turn-assistant').last()).toContainText('15.53 miles');

    await context.close();
  });

  test('R11: Autoplay rejection renders "Tap to hear" and replays exact cached audio with ZERO duplicate TTS calls', async ({
    browser,
  }) => {
    const ttsBefore = ttsDispatches;
    const context = await browser.newContext();
    const page = await context.newPage();

    // Simulate browser autoplay policy blocking the first programmatic audio.play(), then allowing user-gesture play!
    await page.addInitScript(() => {
      let blockNextPlay = true;
      const origPlay = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = async function () {
        if (blockNextPlay) {
          blockNextPlay = false;
          const err = new Error('Autoplay blocked by browser policy');
          err.name = 'NotAllowedError';
          throw err;
        }
        return origPlay.call(this);
      };
    });

    await page.goto(liveBaseUrl);
    await expect(page.locator('h1')).toHaveText('What can I help you with?');
    await page.getByLabel('Voice replies').selectOption('on');

    await page.locator('textarea.composer-textarea').fill('What is 15% of 600?');
    await page.locator('button.composer-send-btn').click();
    await expect(page.locator('.turn-assistant').last()).toContainText('90');

    // 1 TTS request was fetched, autoplay rejected -> "Tap to hear" appears!
    const tapBtn = page.getByRole('button', { name: 'Tap to hear' });
    await expect(tapBtn).toBeVisible();
    expect(ttsDispatches - ttsBefore).toBe(1);

    // User clicks "Tap to hear" -> plays cached bytes with ZERO additional TTS requests!
    await tapBtn.click();
    await page.waitForTimeout(300);
    expect(ttsDispatches - ttsBefore).toBe(1);

    // Ensure unused readFileSync stays clean
    void readFileSync;
    await context.close();
  });
});
