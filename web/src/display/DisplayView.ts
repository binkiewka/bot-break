import {
  assetUrl,
  ARENA_CONFIGS,
  clientToStageNormalized,
  computeLetterboxRect,
  STAGE_HEIGHT,
  STAGE_WIDTH,
  THEME_ARENA_ORDER,
  type ArenaId,
  type BotEntity,
  type BotType,
  type CalibrationTarget,
  type CreateRoomResponse,
  type CursorPosition,
  type LetterboxRect,
  type MatchPhase,
  type PlayerResult,
  type PublicSeat,
  type RoomOptions,
  type ServerMessage,
  type StageEvent,
  type ThemeId,
} from '@bot-break/shared';
import QRCode from 'qrcode';
import {
  getArenaText,
  t,
  toggleLocale,
  translateAwardTitle,
  translateBoosterLabel,
  translateIdentityName,
  translatePaText,
  translateServerError,
  translateStageEventLabel,
} from '../shared/i18n.js';
import { newCommandId } from '../shared/commandId.js';
import { BotBreakWsClient } from '../shared/wsClient.js';
import { VoiceClient } from '../shared/voiceClient.js';
import { ArenaRenderer, type ActiveVfxEffect } from './ArenaRenderer.js';
import { AudioEngine } from './AudioEngine.js';
import { SnapshotBuffer } from './SnapshotBuffer.js';
import type { RenderCursor } from './CursorLayer.js';

interface DisplaySeatState {
  publicSeat: PublicSeat;
  targetX: number;
  targetY: number;
  renderX: number;
  renderY: number;
  pulseAlpha: number;
}

export class DisplayView {
  private readonly root: HTMLElement;
  private readonly ws = new BotBreakWsClient();
  private readonly voice = new VoiceClient(this.ws);
  private readonly audio = new AudioEngine();
  private readonly renderer = new ArenaRenderer();

  private roomCode = '';
  private hostToken = '';
  private matchId = '';
  private isHost = false;
  private phase: MatchPhase = 'warmup';
  private wave: 1 | 2 | 3 = 1;
  private remainingMs = 0;
  private soloPractice = false;
  private tournamentStage = 0;
  private tournamentComplete = true;
  private nextArenaId: ArenaId | undefined = undefined;
  private currentArenaId: ArenaId = 'depot';
  private activeEvent: StageEvent | undefined = undefined;
  private beltDirectionSign: 1 | -1 = 1;
  private serverOffsetMs = 0;
  private options: RoomOptions = {
    phonesOnly: false,
    themeId: 'depot',
    arenaId: 'depot',
    tournamentMode: false,
  };

  private localSeatId: string | null = null;
  private localSeatToken: string | null = null;
  private localCursor = { x: 0.5, y: 0.5 };
  private localAimSeq = 1;
  private lastAimSentMs = 0;

  private readonly seats = new Map<string, DisplaySeatState>();
  private bots: BotEntity[] = [];
  private readonly snapshotBuffer = new SnapshotBuffer();
  private staleConnection = false;
  private wsConnected = false;
  private calibrationTarget: CalibrationTarget | undefined = undefined;
  private readonly effects: ActiveVfxEffect[] = [];
  private results: PlayerResult[] = [];
  private pendingPairRequests: Array<{
    ticketId: string;
    nickname: string;
    inputMode: 'motion' | 'trackpad';
  }> = [];

  private reducedEffects = false;
  private drawerOpen = true;
  private pairModeTicket = false;
  private debugMode = new URLSearchParams(window.location.search).get('debug') === '1';

  private assetStatusEl!: HTMLElement;
  private canvas!: HTMLCanvasElement;
  private ctx!: CanvasRenderingContext2D;
  private stageWrap!: HTMLElement;
  private stageRect: LetterboxRect = { x: 0, y: 0, width: 1280, height: 720 };

  private hudEl!: HTMLElement;
  private debugEl!: HTMLElement;
  private brandTitleEl!: HTMLElement;
  private roomCodeEl!: HTMLElement;
  private timerBadgeEl!: HTMLElement;
  private wavePillEl!: HTMLElement;
  private eventPillEl!: HTMLElement;
  private paTickerEl!: HTMLElement;
  private paToastEl!: HTMLElement;
  private paToastTimer: number | null = null;
  private pairQrRevertTimer: number | null = null;
  private mouseBtn!: HTMLButtonElement;
  private muteBtn!: HTMLButtonElement;
  private fxBtn!: HTMLButtonElement;
  private voiceBtn!: HTMLButtonElement;
  private voicePanelEl!: HTMLElement;
  private voiceStatusEl!: HTMLElement;
  private voiceNoticeEl!: HTMLElement;
  private voiceJoinTvBtn!: HTMLButtonElement;
  private voiceJoinBtn!: HTMLButtonElement;
  private voiceMuteBtn!: HTMLButtonElement;
  private voiceDeafenBtn!: HTMLButtonElement;
  private voiceLeaveBtn!: HTMLButtonElement;
  private voicePeersEl!: HTMLElement;
  private voiceOpen = false;
  private pairDrawerEl!: HTMLElement;
  private qrContainer!: HTMLElement;
  private ctrlUrlEl!: HTMLElement;
  private qrHeadingEl!: HTMLElement;
  private copyInviteBtn!: HTMLButtonElement;

  private warmupCardEl!: HTMLElement;
  private warmupKickerEl!: HTMLElement;
  private warmupTitleEl!: HTMLElement;
  private warmupBriefEl!: HTMLElement;
  private warmupPortrait1El!: HTMLElement;
  private warmupPortrait2El!: HTMLElement;
  private themeSwitcherEl!: HTMLElement;
  private themeDepotBtn!: HTMLButtonElement;
  private themeRangeBtn!: HTMLButtonElement;
  private arenaMechanicEl!: HTMLElement;
  private arenaSignatureEl!: HTMLElement;
  private arenaSlotBtns: HTMLButtonElement[] = [];
  private warmupLegendEl!: HTMLElement;
  private lastLegendTheme: ThemeId | null = null;
  private tourModeBtn!: HTMLButtonElement;
  private startMatchBtn!: HTMLButtonElement;
  private soloBtn!: HTMLButtonElement;
  private phonesOnlyBtn!: HTMLButtonElement;
  private pairPhoneBtn!: HTMLButtonElement;

  private countdownEl!: HTMLElement;
  private countdownNumEl!: HTMLElement;
  private countdownSubEl!: HTMLElement;
  private lastCountdownShown = -1;

  private resultsEl!: HTMLElement;
  private resultsTitleEl!: HTMLElement;
  private resultsListEl!: HTMLElement;
  private nextShiftBtn!: HTMLButtonElement;
  private rematchBtn!: HTMLButtonElement;
  private warmupBackBtn!: HTMLButtonElement;

  private pairDialog!: HTMLDialogElement;
  private pairDialogText!: HTMLElement;
  private pairApproveBtn!: HTMLButtonElement;
  private pairDeclineBtn!: HTMLButtonElement;

  private sessionStatusEl!: HTMLElement;
  private sessionTitleEl!: HTMLElement;
  private sessionBodyEl!: HTMLElement;
  private sessionRetryBtn!: HTMLButtonElement;
  private wsListenersBound = false;
  private autoMouseOnConnect = false;

  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private readonly boundResize = () => this.resizeCanvas();
  private readonly boundWindowKeydown = (ev: KeyboardEvent) => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    if (ev.key !== 'm' && ev.key !== 'M') return;
    const target = ev.target as HTMLElement | null;
    if (target && target.closest('input, textarea, select')) return;
    const vs = this.voice.getState();
    if (vs.joined && !vs.listenOnly) {
      ev.preventDefault();
      this.voice.toggleMute();
    }
  };
  private fpsSamples: number[] = [];
  private lastFrameMs = performance.now();
  private lastTickMs = performance.now();

  constructor(root: HTMLElement) {
    this.root = root;
    this.reducedEffects = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  async mount(): Promise<void> {
    this.renderShell();
    this.bindEvents();
    this.resizeCanvas();
    window.addEventListener('resize', this.boundResize);
    window.addEventListener('keydown', this.boundWindowKeydown);
    document.addEventListener('fullscreenchange', this.boundResize);
    this.voice.onChange(() => {
      this.renderVoiceUi();
      this.renderScoreHud();
    });
    this.renderer.onReadyChange(() => {
      this.syncAssetReadinessUi();
    });
    this.renderVoiceUi();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resizeCanvas());
      this.resizeObserver.observe(this.stageWrap);
    }

    const params = new URLSearchParams(window.location.search);
    const existingCode = params.get('room');
    this.autoMouseOnConnect = params.get('mouse') === '1';
    this.pairModeTicket = params.get('pair') === '1';

    this.startLoop();

    if (existingCode) {
      this.roomCode = existingCode.toUpperCase();
      this.hostToken = sessionStorage.getItem(`bb_host_${this.roomCode}`) ?? '';
      await this.connectCurrentRoom();
      return;
    }

    await this.createAndConnectRoom();
  }

  private async createAndConnectRoom(): Promise<void> {
    this.sessionRetryBtn.disabled = true;
    const result = await this.createRoom();
    this.sessionRetryBtn.disabled = false;
    if (!result.ok) {
      this.showSessionOverlay(result.code);
      return;
    }
    this.hideSessionOverlay();
    await this.connectCurrentRoom();
  }

  private async connectCurrentRoom(): Promise<void> {
    this.updateRoomBadge();
    await this.renderLobbyQr();

    if (!this.wsListenersBound) {
      this.wsListenersBound = true;
      this.ws.onMessage((msg) => this.handleServerMessage(msg));
      this.ws.onStatus((connected, rtt) => {
        this.wsConnected = connected;
        this.updateDebugHud(connected, rtt);
      });
    }

    this.ws.connect(() => {
      this.ws.send({
        type: 'hello_display',
        roomCode: this.roomCode,
        hostToken: this.hostToken || undefined,
      });
      if (this.localSeatToken || (this.autoMouseOnConnect && !this.localSeatId)) {
        this.joinMouseSeat();
      }
      if (this.pairModeTicket) {
        this.ws.send({ type: 'create_pair_ticket' });
      }
      this.voice.handleWsReconnect(
        this.localSeatId
          ? t('disp.deskMouseNick')
          : this.isHost
            ? t('voice.hostScreenLabel')
            : t('voice.remoteScreenLabel')
      );
    });
  }

  private async createRoom(): Promise<
    | { ok: true }
    | { ok: false; code: 'SERVER_FULL' | 'RATE_LIMITED' | 'CREATE_FAILED' }
  > {
    let res: Response;
    try {
      res = await fetch('/api/rooms', { method: 'POST' });
    } catch {
      return { ok: false, code: 'CREATE_FAILED' };
    }
    if (!res.ok) {
      if (res.status === 503) return { ok: false, code: 'SERVER_FULL' };
      if (res.status === 429) return { ok: false, code: 'RATE_LIMITED' };
      return { ok: false, code: 'CREATE_FAILED' };
    }
    const data = (await res.json()) as CreateRoomResponse;
    this.roomCode = data.roomCode;
    this.hostToken = data.hostToken;
    this.matchId = data.matchId;
    sessionStorage.setItem(`bb_host_${this.roomCode}`, this.hostToken);
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('room', this.roomCode);
    window.history.replaceState({}, '', nextUrl.toString());
    return { ok: true };
  }

  private showSessionOverlay(
    kind: 'SERVER_FULL' | 'RATE_LIMITED' | 'IDLE_EXPIRED' | 'CREATE_FAILED'
  ): void {
    const titleKey =
      kind === 'SERVER_FULL'
        ? 'disp.serverFullTitle'
        : kind === 'RATE_LIMITED'
          ? 'disp.rateLimitedTitle'
          : kind === 'IDLE_EXPIRED'
            ? 'disp.idleExpiredTitle'
            : 'disp.createFailedTitle';
    const bodyKey =
      kind === 'SERVER_FULL'
        ? 'disp.serverFullBody'
        : kind === 'RATE_LIMITED'
          ? 'disp.rateLimitedBody'
          : kind === 'IDLE_EXPIRED'
            ? 'disp.idleExpiredBody'
            : 'disp.createFailedBody';
    this.sessionTitleEl.textContent = t(titleKey);
    this.sessionBodyEl.textContent = t(bodyKey);
    this.sessionRetryBtn.textContent =
      kind === 'IDLE_EXPIRED' ? t('disp.newRoom') : t('disp.retryRoom');
    this.sessionStatusEl.hidden = false;
    this.warmupCardEl.hidden = true;
    this.pairDrawerEl.hidden = true;
    this.countdownEl.hidden = true;
    this.resultsEl.hidden = true;
    this.paTickerEl.textContent = t('disp.paNotice', { text: t(titleKey) });
  }

  private hideSessionOverlay(): void {
    this.sessionStatusEl.hidden = true;
    this.warmupCardEl.hidden = this.phase !== 'warmup';
    this.pairDrawerEl.hidden = !this.drawerOpen;
  }

  private renderShell(): void {
    const initialArena = getArenaText('depot');
    this.root.innerHTML = `
      <div class="display-shell">
        <header class="display-topbar">
          <div class="brand-cluster">
            <img class="brand-logo" src="${assetUrl('/assets/depot_logo.png')}" alt="BOT BREAK" />
            <div>
              <h1 class="brand-title" id="bb-brand-title">${escapeHtml(initialArena.name.toUpperCase())}</h1>
              <p class="brand-sub" id="bb-pa-ticker">${t('disp.paDefault')}</p>
            </div>
          </div>

          <div style="display:flex;align-items:center;gap:0.55rem;flex-wrap:wrap;">
            <div class="room-badge" aria-live="polite">
              <span style="font-size:0.78rem;color:var(--text-muted);font-weight:700;">${t('disp.room')}</span>
              <span class="room-code-text" id="bb-room-code">----</span>
            </div>
            <div class="room-badge" aria-live="off">
              <span id="bb-wave-pill" class="pill-tiny">${t('disp.waveWarmup')}</span>
              <span id="bb-event-pill" class="event-pill" hidden></span>
              <span class="room-code-text" style="color:var(--accent-cyan);letter-spacing:0.06em;" id="bb-timer-badge">1:30</span>
            </div>
          </div>

          <details class="shift-controls"><summary>${t('disp.settings')}</summary><div class="toolbar-actions" role="toolbar" aria-label="Display controls">
            <button type="button" id="bb-play-mouse" class="btn-primary">${t('disp.playMouse')}</button>
            <button type="button" id="bb-copy-invite">${t('disp.copyInvite')}</button>
            <button type="button" id="bb-toggle-fx" aria-pressed="${this.reducedEffects}">${t('disp.reducedFx')}</button>
            <button type="button" id="bb-toggle-mute" aria-pressed="false">${t('disp.soundOn')}</button>
            <button type="button" id="bb-fullscreen">${t('disp.fullscreen')}</button>
            <button type="button" id="bb-toggle-qr" aria-pressed="true">${t('disp.phoneQr')}</button>
            <button type="button" id="bb-voice-btn" aria-pressed="false">${t('voice.btnOff')}</button>
            <button type="button" id="bb-lang-toggle" title="${t('lang.toggleTitle')}">${t('lang.toggleBtn')}</button>
          </div></details>
        </header>

        <main class="stage-wrap" id="bb-stage-wrap">
          <canvas
            id="bb-stage-canvas"
            class="stage-canvas"
            width="${STAGE_WIDTH}"
            height="${STAGE_HEIGHT}"
            tabindex="0"
            aria-label="Bot Break Depot Arena. Use mouse or arrow keys and Space to tag rogue bots."
          ></canvas>

          <div class="asset-status" id="bb-asset-status" hidden role="status" aria-live="polite">
            <p>${t('canvas.failed')}</p>
            <button type="button" id="bb-asset-retry">${t('canvas.retry')}</button>
          </div>
          <section class="session-status" id="bb-session-status" hidden role="alert" aria-live="assertive">
            <h2 id="bb-session-title">${t('disp.serverFullTitle')}</h2>
            <p id="bb-session-body">${t('disp.serverFullBody')}</p>
            <button type="button" id="bb-session-retry" class="btn-primary">${t('disp.retryRoom')}</button>
          </section>
          <div class="stage-overlay-hud" id="bb-score-hud" aria-live="polite"></div>
          <div class="pa-toast" id="bb-pa-toast" hidden aria-live="polite"></div>

          <!-- Opt-in room voice chat panel (hidden until opened) -->
          <aside class="voice-panel" id="bb-voice-panel" hidden aria-label="${escapeHtml(t('voice.title'))}">
            <div class="voice-panel-head">
              <strong style="font-size:0.9rem;">${t('voice.title')}</strong>
              <div style="display:flex;align-items:center;gap:0.35rem;">
                <span class="pill-tiny" id="bb-voice-status">${t('voice.statusOff')}</span>
                <button type="button" id="bb-voice-close" class="voice-close-btn" aria-label="Close">✕</button>
              </div>
            </div>
            <p class="voice-hint">${t('voice.optHintDisplay')}</p>
            <div id="bb-voice-notice" class="status-banner" hidden aria-live="polite" style="font-size:0.75rem;padding:0.42rem 0.58rem;"></div>
            <div class="voice-actions">
              <button type="button" id="bb-voice-join-tv" class="btn-primary">${t('voice.joinTvBtn')}</button>
              <button type="button" id="bb-voice-join">${t('voice.joinPcMicBtn')}</button>
              <button type="button" id="bb-voice-mute" hidden>${t('voice.muteBtn')}</button>
              <button type="button" id="bb-voice-deafen" hidden>${t('voice.speakersOn')}</button>
              <button type="button" id="bb-voice-leave" hidden>${t('voice.leaveBtn')}</button>
            </div>
            <div id="bb-voice-peers" class="voice-peers-list" aria-live="polite">
              <div class="voice-empty">${t('voice.emptyPeers')}</div>
            </div>
          </aside>

          <!-- Warm-up control card -->
          <section class="warmup-card" id="bb-warmup-card" aria-label="Shift warm-up">
            <div class="dispatch-kicker" id="bb-warmup-kicker">${t('disp.dispatchDepot')} · ${escapeHtml(initialArena.mechanicName.toUpperCase())}</div>
            <div class="crew-brief"><div><h2 id="bb-warmup-title">${escapeHtml(initialArena.name)}</h2><p id="bb-warmup-brief">${t('disp.brief')}</p></div>
              <div class="crew-portraits" aria-hidden="true"><span class="crew-portrait-sprite" id="bb-warmup-portrait-1"></span><span class="crew-portrait-sprite" id="bb-warmup-portrait-2"></span></div>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;">
              <strong style="font-size:0.92rem;">${t('disp.warmupHeading')}</strong>
              <span class="pill-tiny" id="bb-ready-summary">${t('disp.readySummary', { ready: 0, connected: 0 })}</span>
            </div>
            <div class="theme-switcher" id="bb-theme-switcher" hidden role="group" aria-label="Select game theme">
              <button type="button" id="bb-theme-depot" aria-pressed="true">${t('disp.themeDepot')}</button>
              <button type="button" id="bb-theme-range" aria-pressed="false">${t('disp.themeRange')}</button>
            </div>
            <div class="arena-picker" role="group" aria-label="Select arena" hidden id="bb-arena-picker">
              ${THEME_ARENA_ORDER.depot
                .map(
                  (aid, idx) =>
                    `<button type="button" id="bb-arena-slot-${idx}" data-arena-id="${aid}" aria-pressed="${aid === 'depot'}" style="background-image:url('${ARENA_CONFIGS[aid].thumbAsset}')">${idx + 1} · ${escapeHtml(getArenaText(aid).shortName)}</button>`,
                )
                .join('')}
            </div>
            <p class="arena-mechanic-note" id="bb-arena-mechanic">${t('disp.twist', { text: initialArena.tagline })}</p>
            <div class="warmup-legend" id="bb-warmup-legend" aria-label="Bot scoring legend">
              <span class="legend-chip legend-signature" id="bb-arena-signature">${t('disp.star', { text: initialArena.signatureLabel })}</span>
              <span class="legend-chip legend-runner">${t('disp.legendRunner')}</span>
              <span class="legend-chip legend-skipper">${t('disp.legendSkipper')}</span>
              <span class="legend-chip legend-drone">${t('disp.legendDrone')}</span>
              <span class="legend-chip legend-armored">${t('disp.legendArmored')}</span>
              <span class="legend-chip legend-gold">${t('disp.legendGold')}</span>
              <span class="legend-chip legend-cleaner">${t('disp.legendCleaner')}</span>
              <span class="legend-chip legend-cat">${t('disp.legendCat')}</span>
              <span class="legend-chip legend-emp">${t('disp.legendEmp')}</span>
              <span class="legend-chip legend-boost">${t('disp.legendBoost')}</span>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:0.42rem;">
              <button type="button" id="bb-start-match" class="btn-primary" disabled>${t('disp.startNeed2')}</button>
              <button type="button" id="bb-solo-btn" disabled>${t('disp.soloBtn')}</button>
              <button type="button" id="bb-tour-toggle" aria-pressed="false" hidden>${t('disp.tourToggle', { total: THEME_ARENA_ORDER.depot.length, state: t('disp.stateOff') })}</button>
              <button type="button" id="bb-phones-only" aria-pressed="false" hidden>${t('disp.phonesOnlyToggle', { state: t('disp.stateOff') })}</button>
              <button
                type="button"
                id="bb-pair-phone-btn"
                title="${escapeHtml(t('disp.pairPhoneTitle'))}"
              >${t('disp.pairPhoneBtn')}</button>
            </div>
          </section>

          <!-- Countdown overlay -->
          <div class="countdown-overlay" id="bb-countdown-overlay" hidden>
            <div class="countdown-num" id="bb-countdown-num">3</div>
            <p id="bb-countdown-sub" style="font-size:1.15rem;font-weight:700;color:var(--text-main);">${t('disp.countdownSub')}</p>
          </div>

          <!-- Results overlay -->
          <section class="results-overlay" id="bb-results-overlay" hidden aria-label="Shift results">
            <div class="results-card">
              <div class="dispatch-kicker">${t('disp.report')}</div><h2 style="font-size:1.4rem;" id="bb-results-title">${t('disp.shiftComplete')}</h2>
              <p class="report-note">${t('disp.reportNote')}</p><div id="bb-results-list" class="results-list"></div>
              <div style="display:flex;gap:0.65rem;flex-wrap:wrap;justify-content:flex-end;">
                <button type="button" id="bb-warmup-back" hidden>${t('disp.backWarmup')}</button>
                <button type="button" id="bb-rematch-btn" class="btn-primary" hidden>${t('disp.rematch')}</button>
                <button type="button" id="bb-next-shift-btn" class="btn-primary" hidden>${t('disp.nextShift', { name: '' })}</button>
              </div>
            </div>
          </section>

          <aside class="pair-drawer" id="bb-pair-drawer" aria-label="Join with phone">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;">
              <strong style="font-size:0.95rem;" id="bb-qr-heading">${t('disp.qrLobbyTitle')}</strong>
              <span class="pill-tiny">${t('disp.qrNoInstall')}</span>
            </div>
            <div class="qr-frame">
              <div class="qr-box" id="bb-qr-box" aria-label="Phone controller QR code"></div>
              <div style="display:flex;flex-direction:column;gap:0.35rem;min-width:0;">
                <p style="font-size:0.82rem;color:var(--text-muted);">${t('disp.qrScanOrVisit')}</p>
                <a id="bb-ctrl-url" class="join-url" href="/controller" target="_blank" rel="noopener"></a>
              </div>
            </div>
          </aside>

          <div class="debug-hud" id="bb-debug-hud" ${this.debugMode ? '' : 'hidden'}></div>

          <dialog id="bb-pair-dialog" class="pair-dialog">
            <h2 style="font-size:1.15rem;">${t('disp.pairDialogTitle')}</h2>
            <p id="bb-pair-dialog-text" style="color:var(--text-muted);margin:0.5rem 0 1rem;"></p>
            <div style="display:flex;gap:0.6rem;justify-content:flex-end;">
              <button type="button" id="bb-pair-decline">${t('disp.pairDecline')}</button>
              <button type="button" id="bb-pair-approve" class="btn-primary">${t('disp.pairApprove')}</button>
            </div>
          </dialog>
        </main>
      </div>
    `;

    this.stageWrap = this.root.querySelector('#bb-stage-wrap')!;
    this.assetStatusEl = this.root.querySelector('#bb-asset-status')!;
    this.sessionStatusEl = this.root.querySelector('#bb-session-status')!;
    this.sessionTitleEl = this.root.querySelector('#bb-session-title')!;
    this.sessionBodyEl = this.root.querySelector('#bb-session-body')!;
    this.sessionRetryBtn = this.root.querySelector('#bb-session-retry')!;
    this.sessionRetryBtn.addEventListener('click', () => {
      void this.createAndConnectRoom();
    });
    this.root.querySelector<HTMLButtonElement>('#bb-asset-retry')!.addEventListener('click', (ev) => {
      const button = ev.currentTarget as HTMLButtonElement;
      button.disabled = true;
      this.assetStatusEl.setAttribute('aria-busy', 'true');
      void this.renderer.retryAssets().catch(error => console.error('Arena retry failed', error)).finally(() => {
        button.disabled = false;
        this.assetStatusEl.setAttribute('aria-busy', 'false');
      });
    });
    this.canvas = this.root.querySelector('#bb-stage-canvas')!;
    this.ctx = this.canvas.getContext('2d')!;
    this.hudEl = this.root.querySelector('#bb-score-hud')!;
    this.debugEl = this.root.querySelector('#bb-debug-hud')!;
    this.brandTitleEl = this.root.querySelector('#bb-brand-title')!;
    this.roomCodeEl = this.root.querySelector('#bb-room-code')!;
    this.timerBadgeEl = this.root.querySelector('#bb-timer-badge')!;
    this.wavePillEl = this.root.querySelector('#bb-wave-pill')!;
    this.eventPillEl = this.root.querySelector('#bb-event-pill')!;
    this.paTickerEl = this.root.querySelector('#bb-pa-ticker')!;
    this.paToastEl = this.root.querySelector('#bb-pa-toast')!;
    this.mouseBtn = this.root.querySelector('#bb-play-mouse')!;
    this.muteBtn = this.root.querySelector('#bb-toggle-mute')!;
    this.fxBtn = this.root.querySelector('#bb-toggle-fx')!;
    this.voiceBtn = this.root.querySelector('#bb-voice-btn')!;
    this.voicePanelEl = this.root.querySelector('#bb-voice-panel')!;
    this.voiceStatusEl = this.root.querySelector('#bb-voice-status')!;
    this.voiceNoticeEl = this.root.querySelector('#bb-voice-notice')!;
    this.voiceJoinTvBtn = this.root.querySelector('#bb-voice-join-tv')!;
    this.voiceJoinBtn = this.root.querySelector('#bb-voice-join')!;
    this.voiceMuteBtn = this.root.querySelector('#bb-voice-mute')!;
    this.voiceDeafenBtn = this.root.querySelector('#bb-voice-deafen')!;
    this.voiceLeaveBtn = this.root.querySelector('#bb-voice-leave')!;
    this.voicePeersEl = this.root.querySelector('#bb-voice-peers')!;
    this.pairDrawerEl = this.root.querySelector('#bb-pair-drawer')!;
    this.qrContainer = this.root.querySelector('#bb-qr-box')!;
    this.ctrlUrlEl = this.root.querySelector('#bb-ctrl-url')!;
    this.qrHeadingEl = this.root.querySelector('#bb-qr-heading')!;
    this.copyInviteBtn = this.root.querySelector('#bb-copy-invite')!;

    this.warmupCardEl = this.root.querySelector('#bb-warmup-card')!;
    this.warmupKickerEl = this.root.querySelector('#bb-warmup-kicker')!;
    this.warmupTitleEl = this.root.querySelector('#bb-warmup-title')!;
    this.warmupBriefEl = this.root.querySelector('#bb-warmup-brief')!;
    this.warmupPortrait1El = this.root.querySelector('#bb-warmup-portrait-1')!;
    this.warmupPortrait2El = this.root.querySelector('#bb-warmup-portrait-2')!;
    this.themeSwitcherEl = this.root.querySelector('#bb-theme-switcher')!;
    this.themeDepotBtn = this.root.querySelector('#bb-theme-depot')!;
    this.themeRangeBtn = this.root.querySelector('#bb-theme-range')!;
    this.arenaMechanicEl = this.root.querySelector('#bb-arena-mechanic')!;
    this.warmupLegendEl = this.root.querySelector('#bb-warmup-legend')!;
    this.arenaSignatureEl = this.root.querySelector('#bb-arena-signature')!;
    this.arenaSlotBtns = Array.from(
      this.root.querySelectorAll<HTMLButtonElement>('#bb-arena-picker button'),
    );
    this.tourModeBtn = this.root.querySelector('#bb-tour-toggle')!;
    this.startMatchBtn = this.root.querySelector('#bb-start-match')!;
    this.soloBtn = this.root.querySelector('#bb-solo-btn')!;
    this.phonesOnlyBtn = this.root.querySelector('#bb-phones-only')!;
    this.pairPhoneBtn = this.root.querySelector('#bb-pair-phone-btn')!;

    this.countdownEl = this.root.querySelector('#bb-countdown-overlay')!;
    this.countdownNumEl = this.root.querySelector('#bb-countdown-num')!;
    this.countdownSubEl = this.root.querySelector('#bb-countdown-sub')!;

    this.resultsEl = this.root.querySelector('#bb-results-overlay')!;
    this.resultsTitleEl = this.root.querySelector('#bb-results-title')!;
    this.resultsListEl = this.root.querySelector('#bb-results-list')!;
    this.nextShiftBtn = this.root.querySelector('#bb-next-shift-btn')!;
    this.rematchBtn = this.root.querySelector('#bb-rematch-btn')!;
    this.warmupBackBtn = this.root.querySelector('#bb-warmup-back')!;

    this.pairDialog = this.root.querySelector('#bb-pair-dialog')!;
    this.pairDialogText = this.root.querySelector('#bb-pair-dialog-text')!;
    this.pairApproveBtn = this.root.querySelector('#bb-pair-approve')!;
    this.pairDeclineBtn = this.root.querySelector('#bb-pair-decline')!;

    this.syncWarmupHeader('depot', 'depot');
  }

  private bindEvents(): void {
    this.mouseBtn.addEventListener('click', () => {
      this.audio.unlock();
      this.joinMouseSeat();
    });

    this.copyInviteBtn.addEventListener('click', async () => {
      const inviteUrl = `${window.location.origin}/r/${this.roomCode}`;
      await navigator.clipboard?.writeText(inviteUrl).catch(() => {});
      const prev = this.copyInviteBtn.textContent;
      this.copyInviteBtn.textContent = t('disp.copied');
      window.setTimeout(() => {
        this.copyInviteBtn.textContent = prev || t('disp.copyInvite');
      }, 1500);
    });

    this.root.querySelector('#bb-lang-toggle')?.addEventListener('click', () => {
      toggleLocale();
    });

    this.fxBtn.addEventListener('click', () => {
      this.reducedEffects = !this.reducedEffects;
      this.fxBtn.setAttribute('aria-pressed', String(this.reducedEffects));
      this.root.querySelector<HTMLElement>('.display-shell')!.dataset.reducedFx = String(this.reducedEffects);
    });

    this.muteBtn.addEventListener('click', () => {
      const nextMuted = !this.audio.isMuted();
      this.audio.setMuted(nextMuted);
      this.muteBtn.setAttribute('aria-pressed', String(nextMuted));
      this.muteBtn.textContent = nextMuted ? t('disp.muted') : t('disp.soundOn');
      if (!nextMuted) this.audio.playPaChime();
    });

    const fsBtn = this.root.querySelector('#bb-fullscreen')!;
    fsBtn.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        void this.stageWrap.requestFullscreen?.().catch(() => {});
      } else {
        void document.exitFullscreen?.().catch(() => {});
      }
    });

    const qrBtn = this.root.querySelector('#bb-toggle-qr')!;
    qrBtn.addEventListener('click', () => {
      this.drawerOpen = !this.drawerOpen;
      qrBtn.setAttribute('aria-pressed', String(this.drawerOpen));
      this.pairDrawerEl.hidden = !this.drawerOpen;
    });

    this.voiceBtn.addEventListener('click', () => {
      this.voiceOpen = !this.voiceOpen;
      this.voicePanelEl.hidden = !this.voiceOpen;
      this.voiceBtn.setAttribute('aria-pressed', String(this.voiceOpen || this.voice.getState().joined));
    });

    this.root.querySelector('#bb-voice-close')?.addEventListener('click', () => {
      this.voiceOpen = false;
      this.voicePanelEl.hidden = true;
      this.voiceBtn.setAttribute('aria-pressed', String(this.voice.getState().joined));
    });

    this.voiceJoinTvBtn.addEventListener('click', () => {
      const label = this.localSeatId
        ? t('disp.deskMouseNick')
        : this.isHost
          ? t('voice.hostScreenLabel')
          : t('voice.remoteScreenLabel');
      void this.voice.join(label, 'tv_speakers');
    });

    this.voiceJoinBtn.addEventListener('click', () => {
      const label = this.localSeatId
        ? t('disp.deskMouseNick')
        : this.isHost
          ? t('voice.hostScreenLabel')
          : t('voice.remoteScreenLabel');
      void this.voice.join(label, 'mic_and_speakers');
    });

    this.voicePeersEl.addEventListener('click', (ev) => {
      const btn = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-mute-peer]');
      const peerId = btn?.dataset.mutePeer;
      if (peerId) {
        this.voice.toggleLocalPeerMute(peerId);
      }
    });

    this.voiceMuteBtn.addEventListener('click', () => {
      const st = this.voice.getState();
      if (st.listenOnly) {
        void this.voice.retryMic();
      } else {
        this.voice.toggleMute();
      }
    });

    this.voiceDeafenBtn.addEventListener('click', () => {
      this.voice.toggleDeafen();
    });

    this.voiceLeaveBtn.addEventListener('click', () => {
      this.voice.leave();
    });

    this.startMatchBtn.addEventListener('click', () => {
      if (!this.renderer.isArenaReady(this.getWarmupLaunchArenaId())) return;
      this.audio.unlock();
      this.ws.send({ type: 'start_match', solo: false });
    });

    this.soloBtn.addEventListener('click', () => {
      if (!this.renderer.isArenaReady(this.getWarmupLaunchArenaId())) return;
      this.audio.unlock();
      this.ws.send({ type: 'start_match', solo: true });
    });

    this.phonesOnlyBtn.addEventListener('click', () => {
      this.ws.send({ type: 'set_room_options', phonesOnly: !this.options.phonesOnly });
    });

    this.themeDepotBtn.addEventListener('click', () => {
      this.ws.send({
        type: 'set_room_options',
        themeId: 'depot',
        tournamentMode: false,
      });
    });

    this.themeRangeBtn.addEventListener('click', () => {
      this.ws.send({
        type: 'set_room_options',
        themeId: 'range',
        tournamentMode: false,
      });
    });

    for (const btn of this.arenaSlotBtns) {
      btn.addEventListener('click', () => {
        const arenaId = btn.dataset.arenaId as ArenaId | undefined;
        if (!arenaId) return;
        this.ws.send({
          type: 'set_room_options',
          arenaId,
          tournamentMode: false,
        });
      });
    }

    this.tourModeBtn.addEventListener('click', () => {
      const nextTour = !this.options.tournamentMode;
      const themeOrder = THEME_ARENA_ORDER[this.options.themeId ?? 'depot'];
      this.ws.send({
        type: 'set_room_options',
        tournamentMode: nextTour,
        arenaId: nextTour ? themeOrder[0] : this.options.arenaId,
      });
    });

    this.pairPhoneBtn.addEventListener('click', () => {
      this.ws.send({ type: 'create_pair_ticket' });
    });

    this.nextShiftBtn.addEventListener('click', () => {
      if (this.nextArenaId && !this.renderer.isArenaReady(this.nextArenaId)) return;
      this.audio.unlock();
      this.ws.send({ type: 'next_shift' });
    });

    this.rematchBtn.addEventListener('click', () => {
      if (!this.renderer.isArenaReady(this.getRematchArenaId())) return;
      this.audio.unlock();
      this.ws.send({ type: 'rematch' });
    });

    this.warmupBackBtn.addEventListener('click', () => {
      this.ws.send({ type: 'return_warmup' });
    });

    this.pairApproveBtn.addEventListener('click', () => this.resolvePairDialog(true));
    this.pairDeclineBtn.addEventListener('click', () => this.resolvePairDialog(false));

    // Local PC mouse aiming + clicking inside 16:9 stage
    this.canvas.addEventListener('pointermove', (ev) => {
      if (!this.localSeatId) return;
      const rect = this.canvas.getBoundingClientRect();
      const pt = clientToStageNormalized(ev.clientX, ev.clientY, {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      });
      this.localCursor = { x: pt.x, y: pt.y };
      const localSeat = this.seats.get(this.localSeatId);
      if (localSeat) {
        localSeat.renderX = pt.x;
        localSeat.renderY = pt.y;
        localSeat.targetX = pt.x;
        localSeat.targetY = pt.y;
      }
      const now = performance.now();
      if (now - this.lastAimSentMs >= 20) {
        this.lastAimSentMs = now;
        this.ws.send({
          type: 'aim',
          x: pt.x,
          y: pt.y,
          seq: this.localAimSeq++,
          clientTs: Date.now(),
        });
      }
    });

    this.canvas.addEventListener('pointerdown', (ev) => {
      this.audio.unlock();
      if (!this.localSeatId) return;
      const rect = this.canvas.getBoundingClientRect();
      const pt = clientToStageNormalized(ev.clientX, ev.clientY, {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
      });
      this.localCursor = { x: pt.x, y: pt.y };
      this.fireLocalTag(pt.x, pt.y);
    });

    this.canvas.addEventListener('keydown', (ev) => {
      if (!this.localSeatId) return;
      const step = 0.035;
      let moved = false;
      if (ev.key === 'ArrowLeft') {
        this.localCursor.x = Math.max(0, this.localCursor.x - step);
        moved = true;
      } else if (ev.key === 'ArrowRight') {
        this.localCursor.x = Math.min(1, this.localCursor.x + step);
        moved = true;
      } else if (ev.key === 'ArrowUp') {
        this.localCursor.y = Math.max(0, this.localCursor.y - step);
        moved = true;
      } else if (ev.key === 'ArrowDown') {
        this.localCursor.y = Math.min(1, this.localCursor.y + step);
        moved = true;
      } else if (ev.key === ' ') {
        ev.preventDefault();
        this.audio.unlock();
        this.fireLocalTag(this.localCursor.x, this.localCursor.y);
        return;
      }

      if (moved) {
        ev.preventDefault();
        const localSeat = this.seats.get(this.localSeatId);
        if (localSeat) {
          localSeat.renderX = this.localCursor.x;
          localSeat.renderY = this.localCursor.y;
          localSeat.targetX = this.localCursor.x;
          localSeat.targetY = this.localCursor.y;
        }
        this.ws.send({
          type: 'aim',
          x: this.localCursor.x,
          y: this.localCursor.y,
          seq: this.localAimSeq++,
          clientTs: Date.now(),
        });
      }
    });
  }

  private resolvePairDialog(approve: boolean): void {
    const req = this.pendingPairRequests.shift();
    if (req) {
      this.ws.send({
        type: 'confirm_pair_ticket',
        ticketId: req.ticketId,
        approve,
      });
    }
    this.pairDialog.close();
    if (this.pendingPairRequests.length > 0) {
      this.showNextPairDialog();
    }
  }

  private showNextPairDialog(): void {
    const req = this.pendingPairRequests[0];
    if (!req) return;
    this.pairDialogText.textContent = t('disp.pairDialogBody', {
      nick: req.nickname,
      mode: req.inputMode,
    });
    if (!this.pairDialog.open) {
      this.pairDialog.showModal();
    }
  }

  private joinMouseSeat(): void {
    if (!this.roomCode) return;
    const savedToken =
      this.localSeatToken ??
      sessionStorage.getItem(`bb_mouse_seat_${this.roomCode}`) ??
      undefined;
    this.ws.send({
      type: 'join_seat',
      roomCode: this.roomCode,
      nickname: t('disp.deskMouseNick'),
      inputMode: 'mouse',
      seatToken: savedToken,
    });
  }

  private fireLocalTag(x: number, y: number): void {
    if (!this.localSeatId || !this.matchId) return;
    if (this.phase !== 'warmup' && this.phase !== 'playing') return;
    const seat = this.seats.get(this.localSeatId);
    if (seat) seat.pulseAlpha = 1.0;
    this.audio.playRecallPulse();
    this.effects.push({
      id: crypto.randomUUID(),
      kind: 'pulse',
      x,
      y,
      color: seat?.publicSeat.identity.color ?? '#00E5FF',
      startedAtMs: performance.now(),
      durationMs: 360,
    });
    this.ws.send({
      type: 'tag',
      matchId: this.matchId,
      commandId: newCommandId(),
      x,
      y,
      clientTs: Date.now(),
    });
  }

  private resizeCanvas(): void {
    const padX = 16;
    const padY = 16;
    const availW = Math.max(160, this.stageWrap.clientWidth - padX);
    const availH = Math.max(90, this.stageWrap.clientHeight - padY);
    this.stageRect = computeLetterboxRect(availW, availH);
    this.canvas.style.width = `${Math.floor(this.stageRect.width)}px`;
    this.canvas.style.height = `${Math.floor(this.stageRect.height)}px`;
  }

  private updateRoomBadge(): void {
    this.roomCodeEl.textContent = this.roomCode || '----';
  }

  private async renderLobbyQr(): Promise<void> {
    if (this.pairQrRevertTimer !== null) {
      window.clearTimeout(this.pairQrRevertTimer);
      this.pairQrRevertTimer = null;
    }
    if (!this.roomCode) return;
    this.qrHeadingEl.textContent = t('disp.qrLobbyTitle');
    const ctrlUrl = `${window.location.origin}/controller?room=${this.roomCode}`;
    await this.drawQrUrl(ctrlUrl);
  }

  private async renderPairTicketQr(ticketId: string, expiresAtMs?: number): Promise<void> {
    this.qrHeadingEl.textContent = t('disp.qrPairTitle');
    this.drawerOpen = true;
    this.pairDrawerEl.hidden = false;
    if (this.pairQrRevertTimer !== null) {
      window.clearTimeout(this.pairQrRevertTimer);
    }
    const waitMs = Math.max(1000, (expiresAtMs ?? Date.now() + 300000) - Date.now());
    this.pairQrRevertTimer = window.setTimeout(() => {
      this.pairQrRevertTimer = null;
      void this.renderLobbyQr();
    }, waitMs);
    const ctrlUrl = `${window.location.origin}/controller?room=${this.roomCode}&ticket=${encodeURIComponent(ticketId)}`;
    await this.drawQrUrl(ctrlUrl);
  }

  private async drawQrUrl(ctrlUrl: string): Promise<void> {
    this.ctrlUrlEl.textContent = ctrlUrl;
    this.ctrlUrlEl.setAttribute('href', ctrlUrl);
    const svg = await QRCode.toString(ctrlUrl, {
      type: 'svg',
      margin: 1,
      color: { dark: '#0B132B', light: '#FFFFFF' },
    });
    this.qrContainer.innerHTML = svg;
  }

  private handleServerMessage(msg: ServerMessage): void {
    this.voice.handleServerMessage(msg);
    switch (msg.type) {
      case 'welcome_display': {
        this.matchId = msg.matchId;
        this.isHost = msg.isHost;
        this.themeSwitcherEl.hidden = !this.isHost;
        const arenaPickerEl = this.root.querySelector('#bb-arena-picker') as HTMLElement | null;
        if (arenaPickerEl) arenaPickerEl.hidden = !this.isHost;
        this.tourModeBtn.hidden = !this.isHost;
        this.phonesOnlyBtn.hidden = !this.isHost;
        this.rematchBtn.hidden = !this.isHost;
        this.warmupBackBtn.hidden = !this.isHost;
        this.startMatchBtn.hidden = !this.isHost;
        this.soloBtn.hidden = !this.isHost;
        break;
      }
      case 'welcome_seat': {
        this.localSeatId = msg.seatId;
        this.localSeatToken = msg.seatToken;
        this.matchId = msg.matchId;
        sessionStorage.setItem(`bb_mouse_seat_${this.roomCode}`, msg.seatToken);
        this.mouseBtn.textContent = t('disp.mouseActive', {
          color: translateIdentityName(msg.identity.name),
        });
        this.mouseBtn.disabled = true;
        break;
      }
      case 'room_state': {
        this.matchId = msg.matchId;
        this.phase = msg.phase;
        this.wave = msg.wave;
        this.remainingMs = msg.remainingMs;
        this.soloPractice = msg.soloPractice;
        this.tournamentStage = msg.tournamentStage;
        this.options = msg.options;
        this.currentArenaId = msg.arenaId;
        this.renderer.setArena(msg.arenaId);
        const themeId: ThemeId = msg.options.themeId ?? ARENA_CONFIGS[msg.arenaId].theme;
        const themeOrder = THEME_ARENA_ORDER[themeId];
        const arenaText = getArenaText(msg.arenaId);
        this.brandTitleEl.textContent = arenaText.name.toUpperCase();
        this.syncWarmupHeader(msg.arenaId, themeId);
        this.arenaMechanicEl.textContent = t('disp.twist', { text: arenaText.tagline });
        this.renderWarmupLegend(themeId, arenaText.signatureLabel);
        this.countdownSubEl.textContent =
          themeId === 'range' ? t('disp.countdownSubRange') : t('disp.countdownSub');

        this.themeDepotBtn.setAttribute('aria-pressed', String(themeId === 'depot'));
        this.themeRangeBtn.setAttribute('aria-pressed', String(themeId === 'range'));

        this.phonesOnlyBtn.setAttribute('aria-pressed', String(msg.options.phonesOnly));
        this.phonesOnlyBtn.textContent = t('disp.phonesOnlyToggle', {
          state: msg.options.phonesOnly ? t('disp.stateOn') : t('disp.stateOff'),
        });
        this.tourModeBtn.setAttribute('aria-pressed', String(msg.options.tournamentMode));
        this.tourModeBtn.textContent = t('disp.tourToggle', {
          total: themeOrder.length,
          state: msg.options.tournamentMode ? t('disp.stateOn') : t('disp.stateOff'),
        });
        for (let idx = 0; idx < this.arenaSlotBtns.length; idx++) {
          const btn = this.arenaSlotBtns[idx];
          const aid = themeOrder[idx];
          if (!btn || !aid) continue;
          btn.dataset.arenaId = aid;
          btn.textContent = `${idx + 1} · ${getArenaText(aid).shortName}`;
          btn.style.backgroundImage = `url('${ARENA_CONFIGS[aid].thumbAsset}')`;
          btn.setAttribute('aria-pressed', String(msg.arenaId === aid));
        }
        this.mouseBtn.disabled = Boolean(this.localSeatId) || msg.options.phonesOnly;

        const nextIds = new Set<string>();
        for (const s of msg.seats) {
          nextIds.add(s.seatId);
          const existing = this.seats.get(s.seatId);
          if (existing) {
            existing.publicSeat = s;
          } else {
            this.seats.set(s.seatId, {
              publicSeat: s,
              targetX: 0.5,
              targetY: 0.5,
              renderX: 0.5,
              renderY: 0.5,
              pulseAlpha: 0,
            });
          }
        }
        for (const id of this.seats.keys()) {
          if (!nextIds.has(id)) this.seats.delete(id);
        }

        this.syncPhaseUi();
        this.renderScoreHud();
        break;
      }
      case 'snapshot': {
        this.matchId = msg.matchId;
        this.phase = msg.phase;
        this.wave = msg.wave;
        this.remainingMs = msg.remainingMs;
        this.soloPractice = msg.soloPractice;
        this.tournamentStage = msg.tournamentStage;
        this.beltDirectionSign = msg.beltDirectionSign;
        this.currentArenaId = msg.arenaId;
        this.renderer.setArena(msg.arenaId);

        const nowPerf = performance.now();
        this.ws.observeServerTime(msg.serverTs);
        const serverOffset = this.ws.getServerNowMs() - nowPerf;
        this.serverOffsetMs = serverOffset;
        this.activeEvent = msg.activeEvent
          ? { ...msg.activeEvent, endsAtMs: msg.activeEvent.endsAtMs - serverOffset }
          : undefined;
        this.eventPillEl.hidden = !this.activeEvent;
        if (this.activeEvent) {
          this.eventPillEl.textContent = translateStageEventLabel(this.activeEvent);
        }
        this.bots = msg.bots.map((b) => ({
          ...b,
          recalledAtMs:
            b.recalledAtMs !== undefined ? b.recalledAtMs - serverOffset : undefined,
        }));
        this.snapshotBuffer.push(this.bots, nowPerf, `${msg.matchId}:${msg.arenaId}`);
        this.calibrationTarget = msg.calibrationTarget
          ? {
              ...msg.calibrationTarget,
              lastTaggedAtMs:
                msg.calibrationTarget.lastTaggedAtMs !== undefined
                  ? msg.calibrationTarget.lastTaggedAtMs - serverOffset
                  : undefined,
            }
          : undefined;
        this.syncPhaseUi();
        break;
      }
      case 'cursor_batch': {
        this.applyCursorBatch(msg.cursors);
        break;
      }
      case 'tag_receipt': {
        const seat = this.seats.get(msg.seatId);
        const color = seat?.publicSeat.identity.color ?? '#00E5FF';
        const now = performance.now();

        if (seat && msg.seatId !== this.localSeatId) {
          seat.pulseAlpha = 1.0;
          this.audio.playRecallPulse();
          this.effects.push({
            id: `${msg.commandId}_p`,
            kind: 'pulse',
            x: msg.x,
            y: msg.y,
            color,
            startedAtMs: now,
            durationMs: 360,
          });
        }

        if (msg.result === 'hit') {
          if (msg.boosterLabel) {
            if (msg.targetType === 'boost_magnet') this.audio.playMagnetSweep();
            else if (msg.targetType === 'boost_freeze') this.audio.playTimeFreeze();
            else this.audio.playBoosterPickup();

            this.effects.push({
              id: `${msg.commandId}_b`,
              kind: 'boost_pop',
              x: msg.x,
              y: msg.y,
              color: '#FFD84D',
              startedAtMs: now,
              durationMs: 760,
              label: translateBoosterLabel(msg.boosterLabel),
            });
          } else if (msg.cracked) {
            this.audio.playArmorCrack();
            this.effects.push({
              id: `${msg.commandId}_k`,
              kind: 'armor_crack',
              x: msg.x,
              y: msg.y,
              color: '#FFB800',
              startedAtMs: now,
              durationMs: 480,
              label: msg.practice ? t('vfx.crackedPractice') : t('vfx.crack1Left'),
            });
          } else if (
            msg.targetType === 'cleaner' ||
            msg.targetType === 'depot_cat' ||
            msg.targetType === 'range_civilian' ||
            msg.targetType === 'range_mascot'
          ) {
            if (msg.targetType === 'depot_cat' || msg.targetType === 'range_mascot') {
              this.audio.playCatMeow();
            } else {
              this.audio.playCleanerMope();
            }
            this.effects.push({
              id: `${msg.commandId}_c`,
              kind: 'cleaner_mope',
              x: msg.x,
              y: msg.y,
              color: '#FF6B4A',
              startedAtMs: now,
              durationMs: 740,
              label: msg.practice
                ? t('vfx.careful')
                : msg.targetType === 'depot_cat'
                  ? t('vfx.meowDelta', { delta: msg.pointsDelta })
                  : `${msg.pointsDelta}`,
            });
          } else if (msg.targetType === 'battery_bot' || msg.targetType === 'range_bomb') {
            this.audio.playEmpJam();
            this.effects.push({
              id: `${msg.commandId}_e`,
              kind: 'emp_jam',
              x: msg.x,
              y: msg.y,
              color: '#FFD84D',
              startedAtMs: now,
              durationMs: 720,
              label: msg.practice ? t('vfx.zap') : t('vfx.empJam'),
            });
          } else {
            if (msg.targetType === 'gold_return' || msg.targetType === 'range_gold')
              this.audio.playGoldReturnHit();
            else if (msg.targetType === 'armored_crate' || msg.targetType === 'range_armored')
              this.audio.playArmorBreak();
            else if (msg.targetType === 'range_clay') this.audio.playRangeClayShatter();
            else if (
              msg.targetType === 'range_bullseye' ||
              msg.targetType === 'range_duck' ||
              msg.targetType === 'range_outlaw' ||
              msg.targetType === 'range_ghost' ||
              msg.targetType === 'range_pirate'
            )
              this.audio.playRangeWoodClack();
            else if (
              msg.targetType === 'hover_drone' ||
              msg.targetType === 'cyber_orb' ||
              msg.targetType === 'range_holo'
            )
              this.audio.playDroneHit();
            else if (
              msg.targetType === 'skipper' ||
              msg.targetType === 'cryo_bot' ||
              msg.targetType === 'forge_bot' ||
              msg.targetType === 'sprout_bot'
            )
              this.audio.playSkipperHit();
            else this.audio.playRunnerHit();

            this.effects.push({
              id: `${msg.commandId}_h`,
              kind: 'hit',
              x: msg.x,
              y: msg.y,
              color,
              startedAtMs: now,
              durationMs: 520,
              label: msg.practice ? t('vfx.ok') : `+${msg.pointsDelta}`,
            });
          }
        } else if (msg.result === 'jammed') {
          this.audio.playEmpJam();
          this.effects.push({
            id: `${msg.commandId}_j`,
            kind: 'emp_jam',
            x: msg.x,
            y: msg.y,
            color: '#FFD84D',
            startedAtMs: now,
            durationMs: 360,
            label: t('vfx.jammed'),
          });
        } else if (msg.result === 'taken') {
          this.audio.playTaken();
          this.effects.push({
            id: `${msg.commandId}_t`,
            kind: 'taken',
            x: msg.x,
            y: msg.y,
            color: '#A6B7DD',
            startedAtMs: now,
            durationMs: 380,
            label: t('vfx.taken'),
          });
        } else if (msg.result === 'miss') {
          this.audio.playMiss();
          this.effects.push({
            id: `${msg.commandId}_m`,
            kind: 'miss',
            x: msg.x,
            y: msg.y,
            color: '#6C7FA8',
            startedAtMs: now,
            durationMs: 320,
          });
        }

        if (seat) {
          seat.publicSeat = { ...seat.publicSeat, score: msg.newScore };
          this.renderScoreHud();
        }
        break;
      }
      case 'pa_announcement': {
        const translated = translatePaText(msg.text);
        this.paTickerEl.textContent = t('disp.paPrefix', { text: translated });
        this.showPaToast(translated, msg.tone);
        if (msg.tone === 'boost') {
          this.audio.playStageAlarm();
        } else {
          this.audio.playPaChime(msg.tone === 'priority');
        }
        break;
      }
      case 'pair_ticket_created': {
        void this.renderPairTicketQr(msg.ticketId, msg.expiresAtMs);
        break;
      }
      case 'pair_confirmation_requested': {
        this.pendingPairRequests.push({
          ticketId: msg.ticketId,
          nickname: msg.nickname,
          inputMode: msg.inputMode,
        });
        this.showNextPairDialog();
        break;
      }
      case 'pair_confirmed': {
        void this.renderLobbyQr();
        break;
      }
      case 'match_results': {
        this.results = msg.results;
        this.tournamentComplete = msg.tournamentComplete;
        this.nextArenaId = msg.nextArenaId;
        this.tournamentStage = msg.tournamentStage;
        this.renderResults();
        this.audio.playPaChime(true);
        break;
      }
      case 'error': {
        if (msg.code === 'SEAT_REPLACED') {
          this.localSeatId = null;
          this.localSeatToken = null;
          sessionStorage.removeItem(`bb_mouse_seat_${this.roomCode}`);
          this.mouseBtn.disabled = this.options.phonesOnly;
          this.mouseBtn.textContent = t('disp.playMouse');
        }
        if (msg.code === 'ROOM_IDLE_EXPIRED') {
          this.ws.dispose();
          this.localSeatId = null;
          this.localSeatToken = null;
          this.roomCode = '';
          this.hostToken = '';
          this.phase = 'warmup';
          this.showSessionOverlay('IDLE_EXPIRED');
          break;
        }
        const errText = translateServerError(msg.code, msg.message);
        this.paTickerEl.textContent = t('disp.paNotice', { text: errText });
        break;
      }
    }
  }

  private getWarmupLaunchArenaId(): ArenaId {
    return this.options.tournamentMode
      ? THEME_ARENA_ORDER[this.options.themeId ?? 'depot'][0]
      : this.currentArenaId;
  }

  private getRematchArenaId(): ArenaId {
    return this.options.tournamentMode
      ? THEME_ARENA_ORDER[this.options.themeId ?? 'depot'][0]
      : this.currentArenaId;
  }

  private syncAssetReadinessUi(): void {
    if (this.phase === 'warmup') {
      const launchArenaId = this.getWarmupLaunchArenaId();
      if (launchArenaId !== this.currentArenaId) {
        this.renderer.preloadArena(launchArenaId);
      }
      const artReady = this.renderer.isArenaReady(launchArenaId);
      const connected = [...this.seats.values()].filter((s) => s.publicSeat.connected);
      const readyCount = connected.filter((s) => s.publicSeat.ready).length;
      this.startMatchBtn.disabled = readyCount < 2 || !artReady;
      this.startMatchBtn.textContent = !artReady
        ? t('disp.loadingArenaBtn')
        : readyCount >= 2
          ? t('disp.startReady', { count: readyCount })
          : t('disp.startNeed2');
      this.soloBtn.disabled = connected.length < 1 || !artReady;
      this.soloBtn.textContent = !artReady ? t('disp.loadingArenaBtn') : t('disp.soloBtn');
    } else if (this.phase === 'results') {
      const isTour = this.tournamentStage > 0;
      if (isTour && !this.tournamentComplete && this.nextArenaId) {
        this.renderer.preloadArena(this.nextArenaId);
        const nextReady = this.renderer.isArenaReady(this.nextArenaId);
        const nextName = getArenaText(this.nextArenaId).shortName;
        this.nextShiftBtn.disabled = !nextReady;
        this.nextShiftBtn.textContent = nextReady
          ? t('disp.nextShift', { name: nextName })
          : t('disp.loadingNextShift', { name: nextName });
      } else {
        const rematchArenaId = this.getRematchArenaId();
        this.renderer.preloadArena(rematchArenaId);
        const rematchReady = this.renderer.isArenaReady(rematchArenaId);
        this.rematchBtn.disabled = !rematchReady;
        this.rematchBtn.textContent = rematchReady ? t('disp.rematch') : t('disp.loadingArenaBtn');
      }
    }
  }

  private syncPhaseUi(): void {
    const shell = this.root.querySelector<HTMLElement>('.display-shell');
    if (shell) {
      shell.dataset.phase = this.phase;
      shell.dataset.reducedFx = String(this.reducedEffects);
    }
    this.audio.setAmbience(this.phase === 'playing', this.currentArenaId);
    for (const button of [this.themeDepotBtn, this.themeRangeBtn, this.tourModeBtn, this.phonesOnlyBtn, ...this.arenaSlotBtns]) button.disabled = this.phase !== 'warmup';
    if (this.phase === 'countdown') this.root.querySelector<HTMLDetailsElement>('.shift-controls')?.removeAttribute('open');
    this.warmupCardEl.hidden = this.phase !== 'warmup';
    this.countdownEl.hidden = this.phase !== 'countdown';
    this.resultsEl.hidden = this.phase !== 'results';

    if (this.phase === 'warmup') {
      this.wavePillEl.textContent = t('disp.waveWarmup');
      this.timerBadgeEl.textContent = '1:30';
      const connected = [...this.seats.values()].filter((s) => s.publicSeat.connected);
      const readyCount = connected.filter((s) => s.publicSeat.ready).length;
      const summaryEl = this.root.querySelector('#bb-ready-summary')!;
      summaryEl.textContent = t('disp.readySummary', {
        ready: readyCount,
        connected: connected.length,
      });
      this.syncAssetReadinessUi();
      this.lastCountdownShown = -1;
    } else if (this.phase === 'countdown') {
      this.wavePillEl.textContent = t('disp.waveStarting');
      const sec = Math.max(1, Math.ceil(this.remainingMs / 1000));
      this.countdownNumEl.textContent = String(sec);
      this.timerBadgeEl.textContent = `0:0${sec}`;
      if (sec !== this.lastCountdownShown) {
        this.lastCountdownShown = sec;
        this.audio.playCountdownBeep(false);
      }
    } else if (this.phase === 'playing') {
      if (this.lastCountdownShown !== 0) {
        this.lastCountdownShown = 0;
        this.audio.playCountdownBeep(true);
      }
      const themeOrder = THEME_ARENA_ORDER[this.options.themeId ?? 'depot'];
      if (this.tournamentStage > 0 && this.wave >= 3 && this.tournamentStage < themeOrder.length) {
        const upcomingArena = themeOrder[this.tournamentStage];
        if (upcomingArena) this.renderer.preloadArena(upcomingArena);
      }
      this.wavePillEl.textContent =
        this.tournamentStage > 0
          ? t('disp.waveTour', {
              stage: this.tournamentStage,
              total: themeOrder.length,
              wave: this.wave,
            })
          : this.soloPractice
            ? t('disp.waveSolo', { wave: this.wave })
            : t('disp.wavePlay', { wave: this.wave });
      this.timerBadgeEl.textContent = formatClock(this.remainingMs);
      // Auto-tuck QR drawer during active play so arena stays unobstructed
      if (this.drawerOpen) {
        this.drawerOpen = false;
        this.pairDrawerEl.hidden = true;
        this.root
          .querySelector('#bb-toggle-qr')
          ?.setAttribute('aria-pressed', 'false');
      }
    } else if (this.phase === 'results') {
      this.wavePillEl.textContent = this.soloPractice
        ? t('disp.waveSoloDone')
        : t('disp.waveResults');
      this.timerBadgeEl.textContent = '0:00';
      this.syncAssetReadinessUi();
    }
  }

  private setPortraitSprite(el: HTMLElement, botType: BotType): void {
    const [cols, rows] =
      botType === 'range_armored'
        ? [4, 4]
        : botType.startsWith('range_')
          ? [4, 3]
          : botType === 'runner' || botType === 'skipper' || botType === 'armored_crate'
            ? [5, 4]
            : [5, 3];
    el.style.backgroundImage = `url('${assetUrl(`/assets/${botType}_sheet.png`)}')`;
    el.style.backgroundSize = `${cols * 100}% ${rows * 100}%`;
    el.style.backgroundPosition = '0% 0%';
  }

  private syncWarmupHeader(arenaId: ArenaId, themeId: ThemeId): void {
    const arenaCfg = ARENA_CONFIGS[arenaId];
    const arenaText = getArenaText(arenaId);
    const themeTag = themeId === 'range' ? t('disp.dispatchRange') : t('disp.dispatchDepot');
    this.warmupKickerEl.textContent = `${themeTag} · ${arenaText.mechanicName.toUpperCase()}`;
    this.warmupTitleEl.textContent = arenaText.name;
    this.warmupBriefEl.textContent =
      themeId === 'range' ? t('disp.briefRange') : t('disp.brief');
    this.setPortraitSprite(this.warmupPortrait1El, arenaCfg.signatureBot);
    const distractor =
      arenaCfg.featuredDistractors[0] ?? (themeId === 'range' ? 'range_civilian' : 'cleaner');
    this.setPortraitSprite(this.warmupPortrait2El, distractor);
  }

  private renderWarmupLegend(themeId: ThemeId, signatureLabel: string): void {
    if (this.lastLegendTheme !== themeId) {
      this.lastLegendTheme = themeId;
      if (themeId === 'range') {
        this.warmupLegendEl.innerHTML = `
          <span class="legend-chip legend-signature" id="bb-arena-signature">${t('disp.star', { text: signatureLabel })}</span>
          <span class="legend-chip legend-runner">${t('disp.legendRangeBullseye')}</span>
          <span class="legend-chip legend-skipper">${t('disp.legendRangeSpeed')}</span>
          <span class="legend-chip legend-drone">${t('disp.legendRangeClay')}</span>
          <span class="legend-chip legend-armored">${t('disp.legendRangeArmored')}</span>
          <span class="legend-chip legend-gold">${t('disp.legendRangeGold')}</span>
          <span class="legend-chip legend-cleaner">${t('disp.legendRangeCivilian')}</span>
          <span class="legend-chip legend-cat">${t('disp.legendRangeMascot')}</span>
          <span class="legend-chip legend-emp">${t('disp.legendRangeBomb')}</span>
          <span class="legend-chip legend-boost">${t('disp.legendBoost')}</span>
        `;
      } else {
        this.warmupLegendEl.innerHTML = `
          <span class="legend-chip legend-signature" id="bb-arena-signature">${t('disp.star', { text: signatureLabel })}</span>
          <span class="legend-chip legend-runner">${t('disp.legendRunner')}</span>
          <span class="legend-chip legend-skipper">${t('disp.legendSkipper')}</span>
          <span class="legend-chip legend-drone">${t('disp.legendDrone')}</span>
          <span class="legend-chip legend-armored">${t('disp.legendArmored')}</span>
          <span class="legend-chip legend-gold">${t('disp.legendGold')}</span>
          <span class="legend-chip legend-cleaner">${t('disp.legendCleaner')}</span>
          <span class="legend-chip legend-cat">${t('disp.legendCat')}</span>
          <span class="legend-chip legend-emp">${t('disp.legendEmp')}</span>
          <span class="legend-chip legend-boost">${t('disp.legendBoost')}</span>
        `;
      }
      this.arenaSignatureEl = this.warmupLegendEl.querySelector('#bb-arena-signature')!;
    } else {
      this.arenaSignatureEl.textContent = t('disp.star', { text: signatureLabel });
    }
  }

  private renderResults(): void {
    const isTour = this.tournamentStage > 0;
    const totalStages = THEME_ARENA_ORDER[this.options.themeId ?? 'depot'].length;
    if (isTour && !this.tournamentComplete && this.nextArenaId) {
      this.resultsTitleEl.textContent = t('disp.shiftXComplete', {
        stage: this.tournamentStage,
        total: totalStages,
      });
      this.nextShiftBtn.textContent = t('disp.nextShift', {
        name: getArenaText(this.nextArenaId).shortName,
      });
      this.nextShiftBtn.hidden = !this.isHost;
      this.rematchBtn.hidden = true;
    } else if (isTour && this.tournamentComplete) {
      this.resultsTitleEl.textContent = t('disp.tourComplete', { total: totalStages });
      this.nextShiftBtn.hidden = true;
      this.rematchBtn.hidden = !this.isHost;
    } else {
      this.resultsTitleEl.textContent = t('disp.shiftComplete');
      this.nextShiftBtn.hidden = true;
      this.rematchBtn.hidden = !this.isHost;
    }
    this.syncAssetReadinessUi();

    this.resultsListEl.innerHTML = this.results
      .map((r) => {
        const showTour = isTour && r.tournamentScore !== undefined;
        const displayRank =
          isTour && this.tournamentComplete && r.tournamentRank !== undefined
            ? r.tournamentRank
            : r.rank;
        const displayTied =
          isTour && this.tournamentComplete && r.tournamentTied !== undefined
            ? r.tournamentTied
            : r.tied;
        const rankText = displayTied ? `#${displayRank} TIE` : `#${displayRank}`;
        const awardText = r.awardTitle ? translateAwardTitle(r.awardTitle) : undefined;
        return `
          <div class="result-row ${displayRank === 1 ? 'employee-winner' : ''}" style="--seat-color:${r.identity.color}">
            <img class="employee-portrait" src="${assetUrl(`/assets/${r.stats.catHits > 0 ? 'depot_cat' : r.stats.cleanerHits > 0 ? 'cleaner' : 'runner'}_portrait.png`)}" alt="">
            <div style="display:flex;align-items:center;gap:0.65rem;">
              <strong style="min-width:52px;color:${displayRank === 1 ? 'var(--accent-warn)' : 'var(--text-muted)'};">${rankText}</strong>
              <span style="color:${r.identity.color};font-size:1.15rem;">${shapeGlyph(r.identity.shape)}</span>
              <div>
                <div style="font-weight:800;">${escapeHtml(r.nickname)}</div>
                ${displayRank === 1 ? `<div class="employee-title">${t('disp.employee')}</div>` : ''}
                <div style="font-size:0.76rem;color:var(--text-muted);">
                  ${awardText ? escapeHtml(awardText) : r.inputMode.toUpperCase()}
                </div>
              </div>
            </div>
            <div style="text-align:right;">
              <div style="font-size:1.35rem;font-weight:900;">${showTour && this.tournamentComplete ? r.tournamentScore : r.score}</div>
              ${showTour ? `<div style="font-size:0.72rem;color:var(--accent-cyan);">${t('disp.shiftTourRow', { score: r.score, tour: r.tournamentScore ?? 0 })}</div>` : ''}
            </div>
          </div>
          <div class="employee-stats">
            <span>${t('disp.recalls')} <b>${r.stats.hits}</b></span>
            <span>${t('disp.accuracy')} <b>${(r.stats.shots ?? 0) > 0 ? Math.round((r.stats.successfulShots ?? 0) / r.stats.shots! * 100) + '%' : '—'}</b></span>
            <span class="incident-note">${r.stats.cleanerHits + r.stats.catHits > 0
              ? t('disp.incidentsNote', { cleaner: r.stats.cleanerHits, cat: r.stats.catHits })
              : t('disp.cleanRecord')}</span>
          </div>
        `;
      })
      .join('');

    if (this.isHost) {
      const targetBtn = !this.nextShiftBtn.hidden ? this.nextShiftBtn : this.rematchBtn;
      window.setTimeout(() => targetBtn.focus(), 40);
    }
  }

  private applyCursorBatch(cursors: readonly CursorPosition[]): void {
    for (const c of cursors) {
      if (c.seatId === this.localSeatId) continue;
      const seat = this.seats.get(c.seatId);
      if (seat) {
        seat.targetX = c.x;
        seat.targetY = c.y;
      }
    }
  }

  private renderVoiceUi(): void {
    const st = this.voice.getState();
    const count = st.peers.length;
    const isTvSpeakersMode = st.joined && st.mode === 'tv_speakers' && st.listenOnly;

    if (st.joined) {
      if (isTvSpeakersMode) {
        this.voiceBtn.textContent = t('voice.btnTv', { count });
      } else if (st.listenOnly) {
        this.voiceBtn.textContent = t('voice.btnListen', { count });
      } else if (st.muted) {
        this.voiceBtn.textContent = t('voice.btnMuted', { count });
      } else {
        this.voiceBtn.textContent = t('voice.btnLive', { count });
      }
    } else if (count > 0) {
      this.voiceBtn.textContent = t('voice.btnCount', { count });
    } else {
      this.voiceBtn.textContent = t('voice.btnOff');
    }
    this.voiceBtn.setAttribute('aria-pressed', String(this.voiceOpen || st.joined));

    this.voiceStatusEl.textContent = st.connecting
      ? t('voice.connecting')
      : !st.joined
        ? t('voice.statusOff')
        : isTvSpeakersMode
          ? t('voice.statusTvSpeakers')
          : st.listenOnly
            ? t('voice.statusListen')
            : st.muted
              ? t('voice.statusMuted')
              : t('voice.statusLive');
    this.voiceStatusEl.style.color = st.joined
      ? isTvSpeakersMode
        ? 'var(--accent-ok)'
        : st.listenOnly
          ? 'var(--accent-warn)'
          : st.muted
            ? 'var(--text-muted)'
            : 'var(--accent-ok)'
      : 'var(--text-muted)';

    if (st.notice) {
      this.voiceNoticeEl.textContent = st.notice;
      this.voiceNoticeEl.hidden = false;
    } else {
      this.voiceNoticeEl.hidden = true;
    }

    const showActiveControls = st.joined;
    this.voiceJoinTvBtn.hidden = showActiveControls;
    this.voiceJoinTvBtn.disabled = st.connecting;
    this.voiceJoinBtn.hidden = showActiveControls;
    this.voiceJoinBtn.disabled = st.connecting;
    this.voiceJoinBtn.textContent = st.connecting
      ? t('voice.connecting')
      : t('voice.joinPcMicBtn');

    this.voiceMuteBtn.hidden = !showActiveControls;
    this.voiceMuteBtn.textContent = st.listenOnly
      ? t('voice.retryMicBtn')
      : st.muted
        ? t('voice.unmuteBtn')
        : t('voice.muteBtn');
    this.voiceMuteBtn.setAttribute('aria-pressed', String(st.muted && !st.listenOnly));

    this.voiceDeafenBtn.hidden = !showActiveControls;
    this.voiceDeafenBtn.textContent = st.deafened
      ? t('voice.speakersOff')
      : t('voice.speakersOn');
    this.voiceDeafenBtn.setAttribute('aria-pressed', String(st.deafened));

    this.voiceLeaveBtn.hidden = !showActiveControls;

    if (st.peers.length === 0) {
      this.voicePeersEl.innerHTML = `<div class="voice-empty">${escapeHtml(t('voice.emptyPeers'))}</div>`;
    } else {
      this.voicePeersEl.innerHTML = st.peers
        .map((peer) => {
          const isSelf = peer.peerId === st.selfPeerId;
          const locallyMuted = st.locallyMutedPeerIds.includes(peer.peerId);
          const kindLabel =
            peer.kind === 'display'
              ? t('voice.kindDisplay')
              : t('voice.kindController');
          const icon = peer.listenOnly ? '🎧' : peer.muted ? '🔇' : '🎙';
          const speakingClass = peer.speaking && !peer.muted && !peer.listenOnly ? 'speaking' : '';
          const colorStyle = peer.color ? `--peer-color:${peer.color};` : '';
          const localMuteBtn = !isSelf
            ? `<button type="button" class="voice-peer-mute-btn" data-mute-peer="${escapeHtml(peer.peerId)}" aria-pressed="${locallyMuted}" title="${escapeHtml(locallyMuted ? t('voice.localUnmuteTitle') : t('voice.localMuteTitle'))}">${locallyMuted ? '🔇' : '🔊'}</button>`
            : '';
          return `
            <div class="voice-peer-row">
              <div class="voice-peer-left">
                <span class="voice-dot ${speakingClass}" style="${colorStyle}"></span>
                <span style="font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(peer.label)}${isSelf ? ` <span style="color:var(--accent-cyan);font-weight:600;">${escapeHtml(t('voice.peerYou'))}</span>` : ''}</span>
              </div>
              <div style="display:flex;align-items:center;gap:0.35rem;flex-shrink:0;">
                <span class="voice-peer-kind">${escapeHtml(kindLabel)}</span>
                <span style="font-size:0.82rem;">${icon}</span>
                ${localMuteBtn}
              </div>
            </div>
          `;
        })
        .join('');
    }
  }

  private renderScoreHud(): void {
    const items = [...this.seats.values()];
    if (items.length === 0) {
      this.hudEl.innerHTML = `
        <div class="score-pill" style="--seat-color: var(--accent-orange)">
          <span>${t('disp.hudWaiting')}</span>
        </div>
      `;
      return;
    }

    const voicePeers = this.voice.getState().peers;
    this.hudEl.innerHTML = items
      .map((s) => {
        const p = s.publicSeat;
        const discClass = p.connected ? '' : 'disconnected';
        const voicePeer = voicePeers.find((vp) => vp.seatId === p.seatId);
        const voiceTag = voicePeer
          ? voicePeer.listenOnly || voicePeer.muted
            ? `<span class="hud-voice-tag muted">${voicePeer.listenOnly ? '🎧' : '🔇'}</span>`
            : `<span class="hud-voice-tag ${voicePeer.speaking ? 'speaking' : ''}">🎙</span>`
          : '';
        const readyTag =
          this.phase === 'warmup'
            ? p.ready
              ? `<span style="color:var(--accent-ok);font-size:0.75rem;">${t('disp.hudReady')}</span>`
              : `<span style="color:var(--text-muted);font-size:0.75rem;">${t('disp.hudCalibrating')}</span>`
            : `<span style="font-size:0.72rem;color:var(--text-muted);text-transform:uppercase;">${p.inputMode}</span>`;
        const nowEpoch = Date.now();
        const boostTag =
          p.doublePointsUntilMs && p.doublePointsUntilMs > nowEpoch
            ? '<span style="color:#FFD84D;font-size:0.74rem;font-weight:900;">2×</span>'
            : p.rapidFireUntilMs && p.rapidFireUntilMs > nowEpoch
              ? '<span style="color:#00E5FF;font-size:0.74rem;font-weight:900;">⚡</span>'
              : '';
        const lostTag = !p.connected
          ? `<span style="color:var(--accent-warn);font-size:0.72rem;">${t('disp.hudLost')}</span>`
          : '';
        return `
          <div class="score-pill ${discClass}" style="--seat-color: ${p.identity.color}">
            <span style="color:${p.identity.color};">${shapeGlyph(p.identity.shape)}</span>
            <span>${escapeHtml(p.nickname)}</span>
            ${voiceTag}${readyTag}${boostTag}${lostTag}
            <span class="score-num">${p.score}</span>
          </div>
        `;
      })
      .join('');
  }

  private updateDebugHud(connected: boolean, rttMs: number | null): void {
    if (!this.debugMode) return;
    const avgFps =
      this.fpsSamples.length > 0
        ? Math.round(
            this.fpsSamples.reduce((a, b) => a + b, 0) / this.fpsSamples.length
          )
        : 0;
    this.debugEl.textContent = `WS: ${connected ? 'OK' : 'DOWN'} | RTT: ${rttMs ?? '--'} ms | FPS: ${avgFps} | Bots: ${this.bots.length} | ${this.phase}`;
  }

  private startLoop(): void {
    const tick = (nowMs: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastTickMs) / 1000));
      this.lastTickMs = nowMs;

      const frameDt = nowMs - this.lastFrameMs;
      this.lastFrameMs = nowMs;
      if (frameDt > 0) {
        this.fpsSamples.push(1000 / frameDt);
        if (this.fpsSamples.length > 30) this.fpsSamples.shift();
        if (this.debugMode && this.fpsSamples.length % 15 === 0) {
          this.updateDebugHud(this.wsConnected, this.ws.getRttMs());
        }
      }

      const renderBots = this.snapshotBuffer.sample(nowMs);
      const stale = this.snapshotBuffer.isStale(nowMs);
      if (stale !== this.staleConnection) {
        this.staleConnection = stale;
        this.paTickerEl.textContent = stale ? t('disp.connectionStale') : t('disp.connectionRestored');
      }

      // Silky-smooth 60fps remote cursor interpolation; local mouse remains raw 0ms
      const renderCursors: RenderCursor[] = [];
      const lerpAlpha = 1 - Math.exp(-26 * dt);
      const nowEpoch = nowMs + this.serverOffsetMs;
      for (const s of this.seats.values()) {
        if (!s.publicSeat.connected) continue;
        if (s.publicSeat.seatId !== this.localSeatId) {
          s.renderX += (s.targetX - s.renderX) * lerpAlpha;
          s.renderY += (s.targetY - s.renderY) * lerpAlpha;
        }
        s.pulseAlpha = Math.max(0, s.pulseAlpha - dt * 3.5);
        renderCursors.push({
          seatId: s.publicSeat.seatId,
          nickname: s.publicSeat.nickname,
          identity: s.publicSeat.identity,
          x: s.renderX,
          y: s.renderY,
          pulseAlpha: s.pulseAlpha,
          doublePointsActive:
            Boolean(s.publicSeat.doublePointsUntilMs && s.publicSeat.doublePointsUntilMs > nowEpoch),
          rapidFireActive:
            Boolean(s.publicSeat.rapidFireUntilMs && s.publicSeat.rapidFireUntilMs > nowEpoch),
        });
      }

      while (
        this.effects.length > 0 &&
        nowMs - this.effects[0].startedAtMs >= this.effects[0].durationMs
      ) {
        this.effects.shift();
      }

      const liveEvent =
        this.activeEvent && nowMs < this.activeEvent.endsAtMs ? this.activeEvent : undefined;
      if (!liveEvent && !this.eventPillEl.hidden) {
        this.eventPillEl.hidden = true;
      }

      const arenaReady = String(this.renderer.isArenaReady());
      if (this.canvas.dataset.arenaReady !== arenaReady) {
        this.canvas.dataset.arenaReady = arenaReady;
        this.canvas.setAttribute('aria-busy', String(arenaReady !== 'true'));
      }
      this.assetStatusEl.hidden = !this.renderer.getLoadError();
      this.renderer.render(
        this.ctx,
        nowMs,
        renderBots,
        renderCursors,
        this.effects,
        this.reducedEffects,
        this.calibrationTarget,
        this.beltDirectionSign,
        liveEvent
      );

      this.rafId = window.requestAnimationFrame(tick);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  private showPaToast(
    text: string,
    tone: 'info' | 'priority' | 'cleaner' | 'emp' | 'boost'
  ): void {
    this.paToastEl.textContent = text;
    this.paToastEl.dataset.tone = tone;
    this.paToastEl.hidden = false;
    if (this.paToastTimer !== null) {
      window.clearTimeout(this.paToastTimer);
    }
    this.paToastTimer = window.setTimeout(() => {
      this.paToastEl.hidden = true;
      this.paToastTimer = null;
    }, 3200);
  }

  dispose(): void {
    if (this.paToastTimer !== null) window.clearTimeout(this.paToastTimer);
    if (this.pairQrRevertTimer !== null) window.clearTimeout(this.pairQrRevertTimer);
    if (this.rafId !== null) window.cancelAnimationFrame(this.rafId);
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.boundResize);
    window.removeEventListener('keydown', this.boundWindowKeydown);
    document.removeEventListener('fullscreenchange', this.boundResize);
    this.audio.dispose();
    this.voice.dispose();
    this.ws.dispose();
  }
}

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function shapeGlyph(shape: string): string {
  switch (shape) {
    case 'circle':
      return '●';
    case 'diamond':
      return '◆';
    case 'triangle':
      return '▲';
    case 'square':
      return '■';
    case 'hex':
      return '⬢';
    case 'star':
      return '★';
    default:
      return '●';
  }
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
