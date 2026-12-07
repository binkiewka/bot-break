import {
  assetUrl,
  AIM_SEND_HZ,
  SHIFT_NICKNAMES,
  type InputMode,
  type MatchPhase,
  type PlayerIdentity,
  type ServerMessage,
} from '@bot-break/shared';
import { newCommandId } from '../shared/commandId.js';
import { BotBreakWsClient } from '../shared/wsClient.js';
import { VoiceClient } from '../shared/voiceClient.js';
import { MotionInput, type MotionStatus } from './MotionInput.js';
import { TrackpadInput } from './TrackpadInput.js';
import {
  getShiftNicknames,
  t,
  toggleLocale,
  translateAwardTitle,
  translateBoosterLabel,
  translateIdentityName,
  translateServerError,
} from '../shared/i18n.js';

type ControllerStage = 'join' | 'setup' | 'trigger' | 'results';

export class ControllerView {
  private readonly root: HTMLElement;
  private readonly ws = new BotBreakWsClient();
  private readonly voice = new VoiceClient(this.ws);

  private roomCode = '';
  private pairTicketId: string | null = null;
  private stage: ControllerStage = 'join';
  private displaced = false;
  private disposed = false;
  private readonly boundVisibility = () => {
    if (document.visibilityState !== 'visible' || this.disposed) return;
    if (this.wakeLockEnabled) void this.requestWakeLock();
    if (!this.displaced && this.roomCode && this.seatToken) this.sendJoinSeat();
  };
  private preResultsStage: 'setup' | 'trigger' = 'setup';

  private seatId: string | null = null;
  private seatToken: string | null = null;
  private matchId = '';
  private phase: MatchPhase = 'warmup';
  private identity: PlayerIdentity | null = null;
  private nickname = '';
  private inputMode: 'motion' | 'trackpad' = 'motion';
  private ready = false;
  private score = 0;
  private tournamentScore = 0;
  private tournamentStage = 0;
  private jamTimer: number | null = null;
  private boostTimer: number | null = null;

  private aimX = 0.5;
  private aimY = 0.5;
  private lastSentAimX = -1;
  private lastSentAimY = -1;
  private aimSeq = 1;
  private lastAimSentMs = 0;
  private pendingAimTimer: number | null = null;

  private hapticsEnabled = true;
  private wakeLockSentinel: WakeLockSentinel | null = null;
  private wakeLockEnabled = false;

  private motion!: MotionInput;
  private trackpad!: TrackpadInput;

  private joinPanel!: HTMLElement;
  private setupPanel!: HTMLElement;
  private triggerPanel!: HTMLElement;
  private resultsPanel!: HTMLElement;
  private resultsRankEl!: HTMLElement;
  private resultsScoreEl!: HTMLElement;
  private resultsAwardEl!: HTMLElement;
  private seatHeaderEl!: HTMLElement;

  private roomInput!: HTMLInputElement;
  private nickInput!: HTMLInputElement;
  private joinBtn!: HTMLButtonElement;
  private joinErrorEl!: HTMLElement;

  private seatBannerEl!: HTMLElement;
  private seatNameEl!: HTMLElement;
  private seatScoreEl!: HTMLElement;
  private seatPhaseEl!: HTMLElement;
  private connPillEl!: HTMLElement;
  private langBtn!: HTMLButtonElement;

  private modeMotionBtn!: HTMLButtonElement;
  private modeTrackpadBtn!: HTMLButtonElement;
  private motionPanel!: HTMLElement;
  private trackpadPanel!: HTMLElement;
  private enableMotionBtn!: HTMLButtonElement;
  private calibratePlayBtn!: HTMLButtonElement;
  private trackpadPlayBtn!: HTMLButtonElement;
  private motionMsgEl!: HTMLElement;
  private fallbackSwitchBtn!: HTMLButtonElement;
  private motionPreviewEl!: HTMLElement;
  private motionDotEl!: HTMLElement;
  private sensSlider!: HTMLInputElement;
  private sensValEl!: HTMLElement;

  private triggerSurfaceBtn!: HTMLButtonElement;
  private triggerPulseEl!: HTMLElement;
  private triggerFeedbackEl!: HTMLElement;
  private recenterBtn!: HTMLButtonElement;
  private readyToggleBtn!: HTMLButtonElement;
  private backSetupBtn!: HTMLButtonElement;
  private trackpadTagBtn!: HTMLButtonElement;
  private trackpadFeedbackEl!: HTMLElement;
  private hapticsBtn!: HTMLButtonElement;
  private wakeBtn!: HTMLButtonElement;
  private voiceCountEl!: HTMLElement;
  private voiceNoticeEl!: HTMLElement;
  private voiceJoinMicBtn!: HTMLButtonElement;
  private voiceJoinBtn!: HTMLButtonElement;
  private voiceMuteBtn!: HTMLButtonElement;
  private voiceDeafenBtn!: HTMLButtonElement;
  private voiceLeaveBtn!: HTMLButtonElement;
  private voicePeersEl!: HTMLElement;
  private triggerVoiceMuteBtn!: HTMLButtonElement;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  mount(): void {
    const params = new URLSearchParams(window.location.search);
    const paramRoom = (params.get('room') ?? '').toUpperCase().slice(0, 4);
    const paramTicket = params.get('ticket');
    const nicks = getShiftNicknames(SHIFT_NICKNAMES);
    const randomNick =
      nicks[Math.floor(Math.random() * nicks.length)];
    this.nickname = sessionStorage.getItem('bb_ctrl_nick') ?? randomNick;
    this.roomCode = paramRoom;
    this.pairTicketId = paramTicket;

    this.render();
    this.bindEvents();
    this.voice.onChange(() => this.renderVoiceUi());
    this.renderVoiceUi();

    this.ws.onMessage((msg) => this.handleServerMessage(msg));
    this.ws.onStatus((connected, rtt) => {
      this.connPillEl.textContent = connected
        ? `${t('ctrl.live')}${rtt !== null ? ` · ${rtt}ms` : ''}`
        : t('ctrl.reconnecting');
      this.connPillEl.style.color = connected ? 'var(--accent-green)' : 'var(--accent-gold)';
    });
    this.ws.connect(() => {
      if (!this.displaced && this.roomCode && this.seatToken) {
        this.sendJoinSeat();
        this.voice.handleWsReconnect(this.nickname);
      }
    });

    document.addEventListener('visibilitychange', this.boundVisibility);
  }

  private render(): void {
    this.root.innerHTML = `
      <main class="ctrl-shell">
        <header class="ctrl-header">
          <div style="display:flex;align-items:center;gap:0.55rem;">
            <img src="${assetUrl('/assets/depot_logo.png')}" alt="BOT BREAK" style="width:52px;height:29px;object-fit:cover;border-radius:6px;border:1px solid var(--border-steel);" />
            <h1 style="font-size:1.05rem;font-weight:900;letter-spacing:0.04em;">${t('ctrl.header')}</h1>
          </div>
          <div style="display:flex;align-items:center;gap:0.4rem;">
            <button type="button" id="bb-ctrl-lang-btn" class="pill-tiny" title="${escapeAttr(t('lang.toggleTitle'))}">${t('lang.toggleBtn')}</button>
            <span class="pill-tiny" id="bb-ctrl-conn" aria-live="polite">${t('ctrl.connecting')}</span>
          </div>
        </header>

        <section class="seat-banner" id="bb-seat-header" hidden>
          <div style="display:flex;align-items:center;gap:0.5rem;">
            <span id="bb-seat-shape" style="font-size:1.3rem;">●</span>
            <div>
              <div id="bb-seat-name" style="font-weight:800;font-size:1rem;">Player</div>
              <div style="font-size:0.78rem;color:var(--text-muted);" id="bb-seat-room">----</div>
            </div>
          </div>
          <div style="text-align:right;">
            <div id="bb-seat-phase" style="font-size:0.72rem;color:var(--accent-cyan);text-transform:uppercase;font-weight:800;">${t('ctrl.phaseWarmup')}</div>
            <div id="bb-seat-score" style="font-size:1.3rem;font-weight:900;">0</div>
          </div>
        </section>

        <!-- STAGE 1: JOIN -->
        <section class="ctrl-card" id="bb-join-panel">
          <h2 style="font-size:1.1rem;">${this.pairTicketId ? t('ctrl.joinTitlePair') : t('ctrl.joinTitleClockIn')}</h2>
          <p style="font-size:0.88rem;color:var(--text-muted);">
            ${
              this.pairTicketId
                ? t('ctrl.joinDescPair')
                : t('ctrl.joinDescClockIn')
            }
          </p>

          <div class="field-group">
            <label for="bb-room-input">${t('ctrl.roomCodeLabel')}</label>
            <input
              id="bb-room-input"
              type="text"
              maxlength="4"
              autocomplete="off"
              autocapitalize="characters"
              placeholder="${escapeAttr(t('ctrl.roomPlaceholder'))}"
              value="${this.roomCode}"
              required
            />
          </div>

          <div class="field-group">
            <label for="bb-nick-input">${t('ctrl.nickLabel')}</label>
            <input
              id="bb-nick-input"
              type="text"
              maxlength="18"
              autocomplete="nickname"
              value="${escapeAttr(this.nickname)}"
              required
            />
          </div>

          <div id="bb-join-error" class="status-banner error" hidden role="alert"></div>

          <button type="button" id="bb-join-btn" class="btn-primary" style="min-block-size:52px;font-size:1.05rem;">
            ${this.pairTicketId ? t('ctrl.joinBtnPair') : t('ctrl.joinBtnClockIn')}
          </button>
        </section>

        <!-- STAGE 2: CALIBRATE & SETUP -->
        <section class="ctrl-card" id="bb-setup-panel" hidden>
          <div class="mode-tabs" role="group" aria-label="Control mode">
            <button type="button" id="bb-mode-motion" aria-pressed="true">${t('ctrl.modeMotion')}</button>
            <button type="button" id="bb-mode-trackpad" aria-pressed="false">${t('ctrl.modeTrackpad')}</button>
          </div>

          <div class="motion-pad-panel" id="bb-motion-panel">
            <p style="font-size:0.86rem;color:var(--text-muted);">
              ${t('ctrl.motionSteps')}
            </p>
            <button type="button" id="bb-enable-motion" class="btn-primary">
              ${t('ctrl.enableMotion')}
            </button>
            <div class="motion-preview" id="bb-motion-preview" hidden aria-hidden="true">
              <div class="motion-preview-dot" id="bb-motion-dot"></div>
            </div>
            <button type="button" id="bb-calibrate-play-btn" class="btn-primary" style="min-block-size:56px;font-size:1.08rem;" hidden>
              ${t('ctrl.calibratePlay')}
            </button>
            <div id="bb-motion-msg" class="status-banner" hidden aria-live="polite"></div>
            <button type="button" id="bb-fallback-trackpad" hidden>
              ${t('ctrl.switchTrackpad')}
            </button>
          </div>

          <div id="bb-trackpad-panel" hidden style="display:flex;flex-direction:column;gap:0.65rem;">
            <div class="trackpad-surface" id="bb-trackpad-surface" aria-label="Aiming trackpad">
              <strong style="font-size:0.98rem;">${t('ctrl.trackpadPrompt')}</strong>
              <span style="font-size:0.8rem;color:var(--text-muted);margin-top:0.25rem;">
                ${t('ctrl.trackpadSub')}
              </span>
            </div>
            <button type="button" id="bb-trackpad-tag-btn" class="tag-button" style="min-block-size:78px;">
              ${t('ctrl.tag')}
            </button>
            <div id="bb-trackpad-feedback" class="pill-tiny" style="justify-content:center;" aria-live="polite">
              ${t('ctrl.trackpadReady')}
            </div>
            <button type="button" id="bb-trackpad-ready-btn" class="centre-button">
              ${t('ctrl.markReady')}
            </button>
          </div>

          <div class="field-group">
            <label for="bb-sens-slider">
              ${t('ctrl.sensitivity')} <span id="bb-sens-val">1.0×</span>
            </label>
            <input
              id="bb-sens-slider"
              type="range"
              min="0.5"
              max="2.0"
              step="0.1"
              value="1.0"
            />
          </div>

          <div class="ctrl-toggles">
            <button type="button" id="bb-haptics-btn" aria-pressed="true">${t('ctrl.haptics', { state: t('disp.stateOn') })}</button>
            <button type="button" id="bb-wake-btn" aria-pressed="false">${t('ctrl.wakeAwake')}</button>
          </div>

          <div class="ctrl-voice-box" id="bb-ctrl-voice-box">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:0.45rem;">
              <strong style="font-size:0.88rem;">${t('voice.title')}</strong>
              <span class="pill-tiny" id="bb-ctrl-voice-count">${t('voice.statusOff')}</span>
            </div>
            <p style="font-size:0.78rem;color:var(--text-muted);">${t('voice.optHintController')}</p>
            <div id="bb-ctrl-voice-notice" class="status-banner" hidden aria-live="polite" style="font-size:0.76rem;padding:0.45rem 0.6rem;"></div>
            <div class="ctrl-voice-actions">
              <button type="button" id="bb-ctrl-voice-join-mic" class="btn-primary">${t('voice.joinPhoneMicBtn')}</button>
              <button type="button" id="bb-ctrl-voice-join">${t('voice.joinPhoneBothBtn')}</button>
              <button type="button" id="bb-ctrl-voice-mute" hidden>${t('voice.muteBtn')}</button>
              <button type="button" id="bb-ctrl-voice-deafen" hidden>${t('voice.phoneAudioOff')}</button>
              <button type="button" id="bb-ctrl-voice-leave" hidden>${t('voice.leaveBtn')}</button>
            </div>
            <div id="bb-ctrl-voice-peers" class="ctrl-voice-peers" hidden></div>
          </div>
        </section>

        <!-- STAGE 3: FULL-SCREEN TRIGGER (Motion Play Mode) -->
        <section class="ctrl-trigger-stage" id="bb-trigger-panel" hidden>
          <button type="button" id="bb-trigger-surface" class="fullscreen-trigger-btn">
            <span class="trigger-ring" id="bb-trigger-pulse" aria-hidden="true"></span>
            <span class="trigger-main-label">${t('ctrl.tapAnywhere')}</span>
            <span class="trigger-sub-label" id="bb-trigger-feedback" aria-live="polite">${t('ctrl.triggerDefault')}</span>
          </button>

          <div class="ctrl-bottom-bar">
            <button type="button" id="bb-recenter-btn" class="centre-button">${t('ctrl.recenter')}</button>
            <button type="button" id="bb-ready-toggle-btn" aria-pressed="true">${t('ctrl.readyCheck')}</button>
            <button type="button" id="bb-trigger-voice-mute" hidden>${t('voice.triggerMute')}</button>
            <button type="button" id="bb-back-setup-btn">${t('ctrl.backSetup')}</button>
          </div>
        </section>

        <!-- STAGE 4: END OF SHIFT RESULTS -->
        <section class="ctrl-card ctrl-results-card" id="bb-ctrl-results" hidden aria-live="polite">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:0.5rem;">
            <span class="pill-tiny">${t('ctrl.resComplete')}</span>
            <strong id="bb-ctrl-results-rank" class="ctrl-results-rank">#1</strong>
          </div>
          <div class="ctrl-results-score" id="bb-ctrl-results-score">${t('ctrl.resPts', { score: 0 })}</div>
          <div class="ctrl-results-badge" id="bb-ctrl-results-award" hidden></div>
          <p style="font-size:0.86rem;color:var(--text-muted);">
            ${t('ctrl.resWait')}
          </p>
        </section>
      </main>
    `;

    this.seatHeaderEl = this.root.querySelector('#bb-seat-header')!;
    this.joinPanel = this.root.querySelector('#bb-join-panel')!;
    this.setupPanel = this.root.querySelector('#bb-setup-panel')!;
    this.triggerPanel = this.root.querySelector('#bb-trigger-panel')!;
    this.resultsPanel = this.root.querySelector('#bb-ctrl-results')!;
    this.resultsRankEl = this.root.querySelector('#bb-ctrl-results-rank')!;
    this.resultsScoreEl = this.root.querySelector('#bb-ctrl-results-score')!;
    this.resultsAwardEl = this.root.querySelector('#bb-ctrl-results-award')!;

    this.roomInput = this.root.querySelector('#bb-room-input')!;
    this.nickInput = this.root.querySelector('#bb-nick-input')!;
    this.joinBtn = this.root.querySelector('#bb-join-btn')!;
    this.joinErrorEl = this.root.querySelector('#bb-join-error')!;

    this.seatBannerEl = this.seatHeaderEl;
    this.seatNameEl = this.root.querySelector('#bb-seat-name')!;
    this.seatScoreEl = this.root.querySelector('#bb-seat-score')!;
    this.seatPhaseEl = this.root.querySelector('#bb-seat-phase')!;
    this.connPillEl = this.root.querySelector('#bb-ctrl-conn')!;
    this.langBtn = this.root.querySelector('#bb-ctrl-lang-btn')!;

    this.modeMotionBtn = this.root.querySelector('#bb-mode-motion')!;
    this.modeTrackpadBtn = this.root.querySelector('#bb-mode-trackpad')!;
    this.motionPanel = this.root.querySelector('#bb-motion-panel')!;
    this.trackpadPanel = this.root.querySelector('#bb-trackpad-panel')!;
    this.enableMotionBtn = this.root.querySelector('#bb-enable-motion')!;
    this.calibratePlayBtn = this.root.querySelector('#bb-calibrate-play-btn')!;
    this.trackpadPlayBtn = this.root.querySelector('#bb-trackpad-ready-btn')!;
    this.motionMsgEl = this.root.querySelector('#bb-motion-msg')!;
    this.fallbackSwitchBtn = this.root.querySelector('#bb-fallback-trackpad')!;
    this.motionPreviewEl = this.root.querySelector('#bb-motion-preview')!;
    this.motionDotEl = this.root.querySelector('#bb-motion-dot')!;
    this.sensSlider = this.root.querySelector('#bb-sens-slider')!;
    this.sensValEl = this.root.querySelector('#bb-sens-val')!;

    this.triggerSurfaceBtn = this.root.querySelector('#bb-trigger-surface')!;
    this.triggerPulseEl = this.root.querySelector('#bb-trigger-pulse')!;
    this.triggerFeedbackEl = this.root.querySelector('#bb-trigger-feedback')!;
    this.recenterBtn = this.root.querySelector('#bb-recenter-btn')!;
    this.readyToggleBtn = this.root.querySelector('#bb-ready-toggle-btn')!;
    this.backSetupBtn = this.root.querySelector('#bb-back-setup-btn')!;
    this.trackpadTagBtn = this.root.querySelector('#bb-trackpad-tag-btn')!;
    this.trackpadFeedbackEl = this.root.querySelector('#bb-trackpad-feedback')!;
    this.hapticsBtn = this.root.querySelector('#bb-haptics-btn')!;
    this.wakeBtn = this.root.querySelector('#bb-wake-btn')!;
    this.voiceCountEl = this.root.querySelector('#bb-ctrl-voice-count')!;
    this.voiceNoticeEl = this.root.querySelector('#bb-ctrl-voice-notice')!;
    this.voiceJoinMicBtn = this.root.querySelector('#bb-ctrl-voice-join-mic')!;
    this.voiceJoinBtn = this.root.querySelector('#bb-ctrl-voice-join')!;
    this.voiceMuteBtn = this.root.querySelector('#bb-ctrl-voice-mute')!;
    this.voiceDeafenBtn = this.root.querySelector('#bb-ctrl-voice-deafen')!;
    this.voiceLeaveBtn = this.root.querySelector('#bb-ctrl-voice-leave')!;
    this.voicePeersEl = this.root.querySelector('#bb-ctrl-voice-peers')!;
    this.triggerVoiceMuteBtn = this.root.querySelector('#bb-trigger-voice-mute')!;

    const surface = this.root.querySelector('#bb-trackpad-surface') as HTMLElement;
    this.trackpad = new TrackpadInput(surface, (x, y) => this.pushAim(x, y));
    this.motion = new MotionInput(
      (x, y, force) => this.pushAim(x, y, force),
      (st) => this.handleMotionStatus(st)
    );

    if (!('wakeLock' in navigator)) {
      this.wakeBtn.textContent = t('ctrl.wakeUnsupported');
      this.wakeBtn.disabled = true;
    }

    if (this.roomCode.length === 4) {
      const savedToken = sessionStorage.getItem(`bb_ctrl_seat_${this.roomCode}`);
      if (savedToken) {
        this.seatToken = savedToken;
      }
    }
  }

  private bindEvents(): void {
    this.langBtn.addEventListener('click', () => {
      toggleLocale();
    });

    this.joinBtn.addEventListener('click', () => {
      const code = this.roomInput.value.trim().toUpperCase();
      const nick = this.nickInput.value.trim() || 'Shift Bot';
      if (code.length !== 4) {
        this.showJoinError(t('ctrl.errInvalidCode'));
        return;
      }
      this.displaced = false;
      this.roomCode = code;
      this.nickname = nick;
      sessionStorage.setItem('bb_ctrl_nick', nick);
      this.joinErrorEl.hidden = true;

      if (this.pairTicketId) {
        this.joinBtn.disabled = true;
        this.joinBtn.textContent = t('ctrl.joinBtnWaiting');
        this.ws.send({
          type: 'claim_pair_ticket',
          roomCode: this.roomCode,
          ticketId: this.pairTicketId,
          nickname: this.nickname,
          inputMode: this.inputMode,
        });
      } else {
        this.seatToken =
          sessionStorage.getItem(`bb_ctrl_seat_${this.roomCode}`) ?? null;
        this.sendJoinSeat();
      }
    });

    this.modeMotionBtn.addEventListener('click', () => this.switchMode('motion'));
    this.modeTrackpadBtn.addEventListener('click', () =>
      this.switchMode('trackpad')
    );
    this.fallbackSwitchBtn.addEventListener('click', () =>
      this.switchMode('trackpad')
    );

    this.enableMotionBtn.addEventListener('click', () => {
      void this.motion.enableFromGesture();
    });

    this.calibratePlayBtn.addEventListener('click', () => {
      this.motion.centre();
      this.setReadyState(true);
      if (this.hapticsEnabled) navigator.vibrate?.(25);
      this.setStage('trigger');
    });

    this.trackpadPlayBtn.addEventListener('click', () => {
      this.setReadyState(!this.ready);
    });

    this.sensSlider.addEventListener('input', () => {
      const val = Number(this.sensSlider.value);
      this.sensValEl.textContent = `${val.toFixed(1)}×`;
      this.motion.setSensitivity(val);
      this.trackpad.setSensitivity(val);
    });

    // Full-screen trigger tap handler
    this.triggerSurfaceBtn.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      this.animateTriggerPulse();
      this.fireTag();
    });
    this.triggerSurfaceBtn.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        this.animateTriggerPulse();
        this.fireTag();
      }
    });

    this.recenterBtn.addEventListener('click', () => {
      this.motion.centre();
      this.triggerFeedbackEl.textContent = t('ctrl.recenteredMsg');
      if (this.hapticsEnabled) navigator.vibrate?.(15);
    });

    this.readyToggleBtn.addEventListener('click', () => {
      this.setReadyState(!this.ready);
    });

    this.backSetupBtn.addEventListener('click', () => {
      this.setStage('setup');
    });

    // Trackpad Tag button
    this.trackpadTagBtn.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      this.fireTag();
    });
    this.trackpadTagBtn.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        this.fireTag();
      }
    });

    this.hapticsBtn.addEventListener('click', () => {
      this.hapticsEnabled = !this.hapticsEnabled;
      this.hapticsBtn.setAttribute('aria-pressed', String(this.hapticsEnabled));
      this.hapticsBtn.textContent = t('ctrl.haptics', {
        state: this.hapticsEnabled ? t('disp.stateOn') : t('disp.stateOff'),
      });
    });

    this.wakeBtn.addEventListener('click', async () => {
      this.wakeLockEnabled = !this.wakeLockEnabled;
      this.wakeBtn.setAttribute('aria-pressed', String(this.wakeLockEnabled));
      if (this.wakeLockEnabled) {
        await this.requestWakeLock();
      } else {
        await this.wakeLockSentinel?.release().catch(() => {});
        this.wakeLockSentinel = null;
        this.wakeBtn.textContent = t('ctrl.wakeAwake');
      }
    });

    this.voiceJoinMicBtn.addEventListener('click', () => {
      void this.voice.join(this.nickname, 'phone_mic_only');
    });

    this.voiceJoinBtn.addEventListener('click', () => {
      void this.voice.join(this.nickname, 'mic_and_speakers');
    });

    const onVoiceMuteClick = () => {
      const st = this.voice.getState();
      if (st.listenOnly) {
        void this.voice.retryMic();
      } else {
        this.voice.toggleMute();
      }
    };

    this.voiceMuteBtn.addEventListener('click', onVoiceMuteClick);
    this.triggerVoiceMuteBtn.addEventListener('click', onVoiceMuteClick);

    this.voiceDeafenBtn.addEventListener('click', () => {
      this.voice.toggleDeafen();
    });

    this.voiceLeaveBtn.addEventListener('click', () => {
      this.voice.leave();
    });
  }

  private setStage(stage: ControllerStage): void {
    if (stage === 'setup' || stage === 'trigger') {
      this.preResultsStage = stage;
    }
    this.stage = stage;
    this.joinPanel.hidden = stage !== 'join';
    this.seatHeaderEl.hidden = stage === 'join';
    this.setupPanel.hidden = stage !== 'setup';
    this.triggerPanel.hidden = stage !== 'trigger';
    this.resultsPanel.hidden = stage !== 'results';
  }

  private setReadyState(nextReady: boolean): void {
    this.ready = nextReady;
    this.readyToggleBtn.setAttribute('aria-pressed', String(nextReady));
    this.readyToggleBtn.textContent = nextReady ? t('ctrl.readyCheck') : t('ctrl.tapReady');
    this.trackpadPlayBtn.setAttribute('aria-pressed', String(nextReady));
    this.trackpadPlayBtn.textContent = nextReady ? t('ctrl.readyCheck') : t('ctrl.markReady');
    if (this.seatId) {
      this.ws.send({ type: 'set_ready', ready: nextReady });
    }
  }

  private animateTriggerPulse(): void {
    this.triggerPulseEl.classList.remove('active');
    void this.triggerPulseEl.offsetWidth;
    this.triggerPulseEl.classList.add('active');
  }

  private async requestWakeLock(): Promise<void> {
    if (!('wakeLock' in navigator) || this.disposed || !this.wakeLockEnabled || this.wakeLockSentinel) return;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      if (this.disposed || !this.wakeLockEnabled) { await sentinel.release(); return; }
      this.wakeLockSentinel = sentinel;
      this.wakeBtn.textContent = t('ctrl.wakeOn');
      this.wakeLockSentinel.addEventListener('release', () => {
        if (this.wakeLockSentinel === sentinel) this.wakeLockSentinel = null;
        if (!this.wakeLockEnabled) {
          this.wakeBtn.textContent = t('ctrl.wakeAwake');
        }
      });
    } catch {
      this.wakeLockEnabled = false;
      this.wakeBtn.setAttribute('aria-pressed', 'false');
      this.wakeBtn.textContent = t('ctrl.wakeBlocked');
    }
  }

  private sendJoinSeat(): void {
    this.ws.send({
      type: 'join_seat',
      roomCode: this.roomCode,
      nickname: this.nickname,
      inputMode: this.inputMode,
      seatToken: this.seatToken ?? undefined,
    });
  }

  private switchMode(mode: 'motion' | 'trackpad'): void {
    this.inputMode = mode;
    this.modeMotionBtn.setAttribute('aria-pressed', String(mode === 'motion'));
    this.modeTrackpadBtn.setAttribute('aria-pressed', String(mode === 'trackpad'));

    if (mode === 'motion') {
      this.motionPanel.hidden = false;
      this.trackpadPanel.hidden = true;
    } else {
      this.motion.disable();
      this.motionPanel.hidden = true;
      this.trackpadPanel.hidden = false;
      this.trackpad.setPosition(this.aimX, this.aimY);
      this.setStage('setup');
    }

    if (this.seatId) {
      this.ws.send({
        type: 'update_input_mode',
        inputMode: mode as InputMode,
      });
    }
  }

  private handleMotionStatus(status: MotionStatus): void {
    if (status.state === 'idle') {
      this.enableMotionBtn.hidden = false;
      this.calibratePlayBtn.hidden = true;
      this.motionPreviewEl.hidden = true;
      this.motionMsgEl.hidden = true;
      this.fallbackSwitchBtn.hidden = true;
    } else if (status.state === 'pending') {
      this.enableMotionBtn.disabled = true;
      this.motionMsgEl.hidden = false;
      this.motionMsgEl.className = 'status-banner';
      this.motionMsgEl.textContent = t('ctrl.checkingSensors');
    } else if (status.state === 'active') {
      this.enableMotionBtn.disabled = false;
      this.enableMotionBtn.hidden = true;
      this.calibratePlayBtn.hidden = false;
      this.motionPreviewEl.hidden = false;
      this.motionMsgEl.hidden = true;
      this.fallbackSwitchBtn.hidden = true;
    } else if (status.state === 'error') {
      this.enableMotionBtn.disabled = false;
      this.enableMotionBtn.hidden = false;
      this.calibratePlayBtn.hidden = true;
      this.motionPreviewEl.hidden = true;
      this.motionMsgEl.hidden = false;
      this.motionMsgEl.className = 'status-banner error';
      this.motionMsgEl.textContent = status.reason;
      this.fallbackSwitchBtn.hidden = false;
      if (this.stage === 'trigger') {
        this.setStage('setup');
      }
    }
  }

  private pushAim(x: number, y: number, force = false): void {
    this.aimX = x;
    this.aimY = y;
    if (this.motionDotEl) {
      this.motionDotEl.style.left = `${(x * 100).toFixed(1)}%`;
      this.motionDotEl.style.top = `${(y * 100).toFixed(1)}%`;
    }
    if (
      !force &&
      Math.hypot(x - this.lastSentAimX, y - this.lastSentAimY) < 0.001
    ) {
      return;
    }
    const minGapMs = Math.round(1000 / AIM_SEND_HZ);
    const now = performance.now();
    const elapsed = now - this.lastAimSentMs;
    if (force || elapsed >= minGapMs) {
      if (this.pendingAimTimer !== null) {
        window.clearTimeout(this.pendingAimTimer);
        this.pendingAimTimer = null;
      }
      this.flushAim();
    } else if (this.pendingAimTimer === null) {
      this.pendingAimTimer = window.setTimeout(() => {
        this.pendingAimTimer = null;
        this.flushAim();
      }, minGapMs - elapsed);
    }
  }

  private flushAim(): void {
    if (!this.seatId) return;
    this.lastAimSentMs = performance.now();
    this.lastSentAimX = this.aimX;
    this.lastSentAimY = this.aimY;
    this.ws.send({
      type: 'aim',
      x: this.aimX,
      y: this.aimY,
      seq: this.aimSeq++,
      clientTs: Date.now(),
    });
  }

  private fireTag(): void {
    if (!this.seatId || !this.matchId) return;
    if (this.hapticsEnabled) navigator.vibrate?.(20);
    this.ws.send({
      type: 'tag',
      matchId: this.matchId,
      commandId: newCommandId(),
      x: this.aimX,
      y: this.aimY,
      clientTs: Date.now(),
    });
  }

  private handleServerMessage(msg: ServerMessage): void {
    this.voice.handleServerMessage(msg);
    switch (msg.type) {
      case 'welcome_seat': {
        this.seatId = msg.seatId;
        this.seatToken = msg.seatToken;
        this.displaced = false;
        this.matchId = msg.matchId;
        this.identity = msg.identity;
        this.score = msg.score;
        this.ready = msg.ready;
        this.pairTicketId = null;
        this.flushAim();
        sessionStorage.setItem(`bb_ctrl_seat_${msg.roomCode}`, msg.seatToken);

        this.seatBannerEl.style.setProperty('--seat-color', msg.identity.color);
        this.setupPanel.style.setProperty('--seat-color', msg.identity.color);
        this.triggerPanel.style.setProperty('--seat-color', msg.identity.color);
        this.seatNameEl.textContent = msg.nickname;
        this.seatScoreEl.textContent = String(msg.score);
        const shapeEl = this.root.querySelector('#bb-seat-shape') as HTMLElement;
        shapeEl.style.color = msg.identity.color;
        shapeEl.textContent = shapeGlyph(msg.identity.shape);
        const roomEl = this.root.querySelector('#bb-seat-room') as HTMLElement;
        roomEl.textContent = t('ctrl.roomLabel', {
          code: msg.roomCode,
          color: translateIdentityName(msg.identity.name),
        });

        if (this.stage === 'join') {
          this.setStage('setup');
        }
        break;
      }
      case 'room_state': {
        if (msg.serverTs !== undefined) this.ws.observeServerTime(msg.serverTs);
        this.matchId = msg.matchId;
        this.phase = msg.phase;
        this.tournamentStage = msg.tournamentStage;
        const waveText =
          msg.tournamentStage > 0
            ? t('ctrl.phaseTour', { stage: msg.tournamentStage, wave: msg.wave })
            : t('ctrl.phaseWave', { wave: msg.wave });
        this.seatPhaseEl.textContent =
          msg.phase === 'warmup'
            ? t('ctrl.phaseWarmup')
            : msg.phase === 'countdown'
              ? t('ctrl.phaseReady')
              : msg.phase === 'playing'
                ? waveText
                : t('ctrl.phaseResults');
        this.readyToggleBtn.hidden = msg.phase !== 'warmup';

        const me = msg.seats.find((s) => s.seatId === this.seatId);
        if (me) {
          this.score = me.score;
          this.tournamentScore = me.tournamentScore ?? this.tournamentScore;
          this.ready = me.ready;
          const jamLeft = (me.jammedUntilMs ?? 0) - this.ws.getServerNowMs();
          if (jamLeft > 0) this.triggerEmpJamUi(jamLeft); else this.clearEmpJamUi();
          const boostLeft = Math.max(me.doublePointsUntilMs ?? 0, me.rapidFireUntilMs ?? 0) - this.ws.getServerNowMs();
          if (boostLeft > 0) this.triggerBoostUi(boostLeft); else this.clearBoostUi();
          this.seatScoreEl.textContent = String(me.score);
          this.readyToggleBtn.setAttribute('aria-pressed', String(me.ready));
          this.readyToggleBtn.textContent = me.ready ? t('ctrl.readyCheck') : t('ctrl.tapReady');
        }

        if (this.seatId && this.stage !== 'join') {
          if (msg.phase === 'results') {
            if (this.stage !== 'results') {
              this.resultsRankEl.textContent = 'FINAL';
              this.resultsScoreEl.textContent = t('ctrl.resPts', { score: this.score });
              this.resultsAwardEl.hidden = true;
              this.setStage('results');
            }
          } else if (this.stage === 'results') {
            this.clearEmpJamUi();
            this.setStage(this.preResultsStage);
          }
        }
        break;
      }
      case 'match_results': {
        if (!this.seatId || this.stage === 'join') return;
        this.clearEmpJamUi();
        const mine = msg.results.find((r) => r.seatId === this.seatId);
        if (mine) {
          this.score = mine.score;
          this.seatScoreEl.textContent = String(mine.score);
          const useTour = msg.tournamentMode && msg.tournamentComplete && mine.tournamentRank !== undefined;
          const rankVal = useTour ? mine.tournamentRank! : mine.rank;
          const tiedVal = useTour ? Boolean(mine.tournamentTied) : mine.tied;
          this.resultsRankEl.textContent = tiedVal ? `#${rankVal} TIE` : `#${rankVal}`;
          if (msg.tournamentMode && mine.tournamentScore !== undefined) {
            this.resultsScoreEl.textContent = t('ctrl.resTour', {
              score: mine.score,
              tour: mine.tournamentScore,
            });
          } else {
            this.resultsScoreEl.textContent =
              mine.score === 1
                ? t('ctrl.resPt', { score: mine.score })
                : t('ctrl.resPts', { score: mine.score });
          }
          if (mine.awardTitle) {
            this.resultsAwardEl.textContent = `🏅 ${translateAwardTitle(mine.awardTitle)}`;
            this.resultsAwardEl.hidden = false;
          } else {
            this.resultsAwardEl.hidden = true;
          }
        }
        this.setStage('results');
        break;
      }
      case 'tag_receipt': {
        if (msg.seatId !== this.seatId) return;
        this.score = msg.newScore;
        this.seatScoreEl.textContent = String(msg.newScore);

        if (msg.jammedUntilMs && msg.jammedUntilMs > msg.serverTs) {
          this.triggerEmpJamUi(msg.jammedUntilMs - msg.serverTs);
        }

        let text = t('ctrl.fbMiss');
        if (msg.result === 'jammed') {
          text = t('ctrl.fbJammed');
          if (this.hapticsEnabled) navigator.vibrate?.([90, 40, 90]);
        } else if (msg.result === 'hit') {
          if (msg.boosterLabel) {
            text = translateBoosterLabel(msg.boosterLabel);
            if (msg.targetType === 'boost_double' || msg.boosterLabel.includes('RAPID FIRE')) {
              this.triggerBoostUi(7500);
            }
            if (this.hapticsEnabled) navigator.vibrate?.([20, 25, 20, 25, 45]);
          } else if (msg.practice) {
            text = msg.cracked ? t('ctrl.fbPracticeCrack') : t('ctrl.fbPracticeHit');
          } else if (msg.cracked) {
            text = t('ctrl.fbCracked');
          } else if (msg.targetType === 'cleaner') {
            text = t('ctrl.fbCleaner');
          } else if (msg.targetType === 'depot_cat') {
            text = t('ctrl.fbCat');
          } else if (msg.targetType === 'battery_bot') {
            text = t('ctrl.fbEmp');
          } else if (msg.targetType === 'range_civilian') {
            text = t('ctrl.fbRangeCivilian');
          } else if (msg.targetType === 'range_mascot') {
            text = t('ctrl.fbRangeMascot');
          } else if (msg.targetType === 'range_bomb') {
            text = t('ctrl.fbRangeBomb');
          } else if (msg.targetType === 'gold_return') {
            text = t('ctrl.fbGold', { delta: msg.pointsDelta });
          } else if (msg.targetType === 'armored_crate') {
            text = t('ctrl.fbArmored', { delta: msg.pointsDelta });
          } else if (msg.targetType === 'hover_drone') {
            text = t('ctrl.fbDrone', { delta: msg.pointsDelta });
          } else if (msg.targetType === 'cyber_orb') {
            text = t('ctrl.fbOrb', { delta: msg.pointsDelta });
          } else if (msg.targetType === 'cryo_bot') {
            text = t('ctrl.fbCryo', { delta: msg.pointsDelta });
          } else if (msg.targetType === 'forge_bot') {
            text = t('ctrl.fbForge', { delta: msg.pointsDelta });
          } else if (msg.targetType === 'sprout_bot') {
            text = t('ctrl.fbSprout', { delta: msg.pointsDelta });
          } else if (msg.targetType === 'skipper') {
            text = t('ctrl.fbSkipper', { delta: msg.pointsDelta });
          } else if (msg.targetType === 'range_gold') {
            text = t('ctrl.fbRangeGold', { delta: msg.pointsDelta });
          } else if (msg.targetType === 'range_armored') {
            text = t('ctrl.fbRangeArmored', { delta: msg.pointsDelta });
          } else if (msg.targetType === 'range_clay') {
            text = t('ctrl.fbRangeClay', { delta: msg.pointsDelta });
          } else if (msg.targetType === 'range_duck') {
            text = t('ctrl.fbRangeDuck', { delta: msg.pointsDelta });
          } else if (msg.targetType === 'range_outlaw') {
            text = t('ctrl.fbRangeOutlaw', { delta: msg.pointsDelta });
          } else if (msg.targetType === 'range_ghost') {
            text = t('ctrl.fbRangeGhost', { delta: msg.pointsDelta });
          } else if (msg.targetType === 'range_pirate') {
            text = t('ctrl.fbRangePirate', { delta: msg.pointsDelta });
          } else if (msg.targetType === 'range_holo') {
            text = t('ctrl.fbRangeHolo', { delta: msg.pointsDelta });
          } else if (msg.targetType === 'range_bullseye') {
            text = t('ctrl.fbRangeBullseye', { delta: msg.pointsDelta });
          } else {
            text = t('ctrl.fbRunner', { delta: msg.pointsDelta });
          }
          if (this.hapticsEnabled && !msg.boosterLabel) {
            const isBad =
              msg.targetType === 'cleaner' ||
              msg.targetType === 'depot_cat' ||
              msg.targetType === 'battery_bot' ||
              msg.targetType === 'range_civilian' ||
              msg.targetType === 'range_mascot' ||
              msg.targetType === 'range_bomb';
            navigator.vibrate?.(isBad ? [90, 40, 90] : [25, 30, 40]);
          }
        } else if (msg.result === 'taken') {
          text = t('ctrl.fbTaken');
        } else if (msg.result === 'cooldown') {
          text = t('ctrl.fbCooldown');
        }

        this.triggerFeedbackEl.textContent = text;
        this.trackpadFeedbackEl.textContent = text;
        break;
      }
      case 'snapshot': {
        this.ws.observeServerTime(msg.serverTs);
        break;
      }
      case 'error': {
        if (msg.code === 'SEAT_REPLACED') {
          this.displaced = true;
          this.seatId = null;
          this.motion.disable();
          this.voice.leave();
          this.clearEmpJamUi();
          this.clearBoostUi();
          this.setStage('join');
        }
        this.joinBtn.disabled = false;
        if (
          !this.seatId &&
          this.pairTicketId &&
          (msg.code === 'PAIR_EXPIRED' ||
            msg.code === 'PAIR_INVALID' ||
            msg.code === 'PAIR_USED')
        ) {
          this.pairTicketId = null;
          const nextUrl = new URL(window.location.href);
          nextUrl.searchParams.delete('ticket');
          window.history.replaceState({}, '', nextUrl.toString());

          const headingEl = this.joinPanel.querySelector('h2');
          if (headingEl) headingEl.textContent = t('ctrl.joinTitleClockIn');
          this.joinBtn.textContent = t('ctrl.joinBtnClockIn');
          this.showJoinError(t('ctrl.errPairFallback', { code: this.roomCode }));
          break;
        }
        this.joinBtn.textContent = this.pairTicketId
          ? t('ctrl.joinBtnPair')
          : t('ctrl.joinBtnClockIn');
        const localizedErr = translateServerError(msg.code, msg.message);
        if (!this.seatId) {
          this.showJoinError(localizedErr);
        } else {
          this.triggerFeedbackEl.textContent = localizedErr;
          this.trackpadFeedbackEl.textContent = localizedErr;
        }
        break;
      }
    }
  }

  private triggerBoostUi(durationMs: number): void {
    this.triggerSurfaceBtn.classList.add('boost-active');
    if (this.boostTimer !== null) window.clearTimeout(this.boostTimer);
    this.boostTimer = window.setTimeout(() => this.clearBoostUi(), durationMs);
  }

  private clearBoostUi(): void {
    if (this.boostTimer !== null) {
      window.clearTimeout(this.boostTimer);
      this.boostTimer = null;
    }
    this.triggerSurfaceBtn.classList.remove('boost-active');
  }

  private triggerEmpJamUi(durationMs: number): void {
    this.triggerSurfaceBtn.classList.add('emp-jammed');
    this.trackpadTagBtn.classList.add('emp-jammed');
    const mainLabel = this.triggerSurfaceBtn.querySelector('.trigger-main-label');
    if (mainLabel) mainLabel.textContent = t('ctrl.empMain');
    this.trackpadTagBtn.textContent = t('ctrl.empTag');
    if (this.jamTimer !== null) window.clearTimeout(this.jamTimer);
    this.jamTimer = window.setTimeout(() => this.clearEmpJamUi(), Math.max(200, durationMs));
  }

  private clearEmpJamUi(): void {
    if (this.jamTimer !== null) {
      window.clearTimeout(this.jamTimer);
      this.jamTimer = null;
    }
    this.triggerSurfaceBtn.classList.remove('emp-jammed');
    this.trackpadTagBtn.classList.remove('emp-jammed');
    const mainLabel = this.triggerSurfaceBtn.querySelector('.trigger-main-label');
    if (mainLabel) mainLabel.textContent = t('ctrl.tapAnywhere');
    this.trackpadTagBtn.textContent = t('ctrl.tag');
  }

  private renderVoiceUi(): void {
    const st = this.voice.getState();
    const count = st.peers.length;

    if (st.joined) {
      const micOnTvAudio = !st.listenOnly && !st.muted && st.deafened;
      this.voiceCountEl.textContent = st.listenOnly
        ? `${t('voice.statusListen')} (${count})`
        : st.muted
          ? `${t('voice.statusMuted')} (${count})`
          : micOnTvAudio
            ? `${t('voice.statusPhoneMicTv')} (${count})`
            : `${t('voice.statusLive')} (${count})`;
      this.voiceCountEl.style.color = st.listenOnly
        ? 'var(--accent-warn)'
        : st.muted
          ? 'var(--text-muted)'
          : 'var(--accent-ok)';
    } else if (st.connecting) {
      this.voiceCountEl.textContent = t('voice.connecting');
      this.voiceCountEl.style.color = 'var(--accent-cyan)';
    } else if (count > 0) {
      this.voiceCountEl.textContent = t('voice.btnCount', { count });
      this.voiceCountEl.style.color = 'var(--accent-cyan)';
    } else {
      this.voiceCountEl.textContent = t('voice.statusOff');
      this.voiceCountEl.style.color = 'var(--text-muted)';
    }

    if (st.notice) {
      this.voiceNoticeEl.textContent = st.notice;
      this.voiceNoticeEl.hidden = false;
    } else {
      this.voiceNoticeEl.hidden = true;
    }

    this.voiceJoinMicBtn.hidden = st.joined;
    this.voiceJoinMicBtn.disabled = st.connecting;
    this.voiceJoinMicBtn.textContent = st.connecting
      ? t('voice.connecting')
      : t('voice.joinPhoneMicBtn');

    this.voiceJoinBtn.hidden = st.joined;
    this.voiceJoinBtn.disabled = st.connecting;
    this.voiceJoinBtn.textContent = st.connecting
      ? t('voice.connecting')
      : t('voice.joinPhoneBothBtn');

    this.voiceMuteBtn.hidden = !st.joined;
    this.voiceMuteBtn.textContent = st.listenOnly
      ? t('voice.retryMicBtn')
      : st.muted
        ? t('voice.unmuteBtn')
        : t('voice.muteBtn');
    this.voiceMuteBtn.setAttribute('aria-pressed', String(st.muted && !st.listenOnly));

    this.voiceDeafenBtn.hidden = !st.joined;
    this.voiceDeafenBtn.textContent = st.deafened
      ? t('voice.phoneAudioOff')
      : t('voice.phoneAudioOn');
    this.voiceDeafenBtn.setAttribute('aria-pressed', String(!st.deafened));

    this.voiceLeaveBtn.hidden = !st.joined;

    // Trigger screen stays clutter-free for local couch controllers when voice is off
    this.triggerVoiceMuteBtn.hidden = !st.joined;
    this.triggerVoiceMuteBtn.textContent = st.listenOnly
      ? t('voice.triggerListen')
      : st.muted
        ? t('voice.triggerUnmute')
        : t('voice.triggerMute');
    this.triggerVoiceMuteBtn.setAttribute('aria-pressed', String(st.muted && !st.listenOnly));

    if (st.peers.length === 0) {
      this.voicePeersEl.hidden = true;
      this.voicePeersEl.innerHTML = '';
    } else {
      this.voicePeersEl.hidden = false;
      this.voicePeersEl.innerHTML = st.peers
        .map((peer) => {
          const isSelf = peer.peerId === st.selfPeerId;
          const icon = peer.listenOnly ? '🎧' : peer.muted ? '🔇' : '🎙';
          const speakingClass = peer.speaking && !peer.muted && !peer.listenOnly ? 'speaking' : '';
          const colorStyle = peer.color ? `--peer-color:${peer.color};` : '';
          return `
            <span class="ctrl-voice-chip">
              <span class="voice-dot ${speakingClass}" style="${colorStyle}"></span>
              <span>${escapeHtml(peer.label)}${isSelf ? ` ${escapeHtml(t('voice.peerYou'))}` : ''}</span>
              <span>${icon}</span>
            </span>
          `;
        })
        .join('');
    }
  }

  private showJoinError(message: string): void {
    this.joinErrorEl.textContent = message;
    this.joinErrorEl.hidden = false;
  }

  dispose(): void {
    this.disposed = true;
    document.removeEventListener('visibilitychange', this.boundVisibility);
    this.wakeLockEnabled = false;
    void this.wakeLockSentinel?.release().catch(() => {});
    this.wakeLockSentinel = null;
    this.motion.disable();
    if (this.jamTimer !== null) window.clearTimeout(this.jamTimer);
    if (this.boostTimer !== null) window.clearTimeout(this.boostTimer);
    if (this.pendingAimTimer !== null) window.clearTimeout(this.pendingAimTimer);
    this.voice.dispose();
    this.ws.dispose();
  }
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

function escapeAttr(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
