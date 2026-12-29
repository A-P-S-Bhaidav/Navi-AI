export type InstrumentedVendor = 'sarvam' | 'gemini' | 'openai' | 'public_web' | 'local';

export type InstrumentedOperationKind =
  | 'sarvam_stt'
  | 'sarvam_tts'
  | 'sarvam_doc_parse'
  | 'sarvam_doc_extract'
  | 'gemini_extract'
  | 'openai_extract'
  | 'public_fetch'
  | 'embedding'
  | 'local_ocr'
  | 'local_pdf_text';

export type OperationRouteOutcome =
  | 'dispatched_paid'
  | 'simulated_fixture'
  | 'private_replay_hit'
  | 'static_generic_hit'
  | 'inflight_join'
  | 'local_zero_cost'
  | 'cancelled_before_dispatch'
  | 'blocked_by_budget_or_policy';

export interface ProviderSpyEvent {
  seq: number;
  timestampMs: number;
  vendor: InstrumentedVendor;
  kind: InstrumentedOperationKind;
  outcome: OperationRouteOutcome;
  causation:
    | 'initial_turn'
    | 'initial_play'
    | 'replay'
    | 'slow_replay'
    | 'detail_play'
    | 'neutral_preview'
    | 'neutral_export'
    | 'document_review'
    | 'retrieval'
    | 'other';
  operationId?: string;
  revision?: number;
  locale?: 'hi' | 'en';
  sttSeconds?: number;
  ttsChars?: number;
  pages?: number;
  estimatedMicroInr: number;
  deliveredToUser: boolean;
  reasonCode?: string;
}

const PAID_PROVIDER_HOSTS = new Set([
  'api.sarvam.ai',
  'generativelanguage.googleapis.com',
  'aiplatform.googleapis.com',
  'api.openai.com',
]);

export class UnauthorizedLiveProviderCallError extends Error {
  public readonly host: string;
  constructor(url: string, host: string) {
    super(
      `BLOCKED LIVE PAID NETWORK CALL to "${host}" (${url}) while zero-paid-call guard is active.`,
    );
    this.name = 'UnauthorizedLiveProviderCallError';
    this.host = host;
  }
}

export class ProviderCallSpy {
  private events: ProviderSpyEvent[] = [];
  private seq = 0;
  private blockLivePaidHosts = true;
  private blockPublicWebHosts = false;

  constructor(opts?: { blockLivePaidHosts?: boolean; blockPublicWebHosts?: boolean }) {
    this.blockLivePaidHosts = opts?.blockLivePaidHosts ?? true;
    this.blockPublicWebHosts = opts?.blockPublicWebHosts ?? false;
  }

  public setBlockLivePaidHosts(block: boolean): void {
    this.blockLivePaidHosts = block;
  }

  public setBlockPublicWebHosts(block: boolean): void {
    this.blockPublicWebHosts = block;
  }

  public assertUrlPermitted(url: string): void {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return;
    }
    const host = parsed.hostname.toLowerCase();
    // Never resolve reserved .invalid test domains on the public network (Section 5.4)
    if (host.endsWith('.invalid') || host === 'invalid') {
      throw new UnauthorizedLiveProviderCallError(url, host);
    }
    if (this.blockLivePaidHosts && PAID_PROVIDER_HOSTS.has(host)) {
      throw new UnauthorizedLiveProviderCallError(url, host);
    }
    if (this.blockPublicWebHosts && host !== '127.0.0.1' && host !== 'localhost') {
      throw new UnauthorizedLiveProviderCallError(url, host);
    }
  }

  public record(evt: Omit<ProviderSpyEvent, 'seq' | 'timestampMs'> & { timestampMs?: number }): ProviderSpyEvent {
    const full: ProviderSpyEvent = {
      ...evt,
      seq: ++this.seq,
      timestampMs: evt.timestampMs ?? Date.now(),
    };
    this.events.push(full);
    return full;
  }

  public getEvents(): readonly ProviderSpyEvent[] {
    return this.events;
  }

  public countDispatchedPaid(kind?: InstrumentedOperationKind): number {
    return this.events.filter(
      (e) => e.outcome === 'dispatched_paid' && (!kind || e.kind === kind),
    ).length;
  }

  public countByOutcome(outcome: OperationRouteOutcome, kind?: InstrumentedOperationKind): number {
    return this.events.filter(
      (e) => e.outcome === outcome && (!kind || e.kind === kind),
    ).length;
  }

  public reset(): void {
    this.events = [];
    this.seq = 0;
  }
}

let globalProviderSpy = new ProviderCallSpy({
  blockLivePaidHosts: process.env.VITEST === 'true' || process.env.ZERO_PAID_CALL_ASSERT === 'true',
});

export function getGlobalProviderSpy(): ProviderCallSpy {
  return globalProviderSpy;
}

export function setGlobalProviderSpyForTests(spy: ProviderCallSpy): void {
  globalProviderSpy = spy;
}
