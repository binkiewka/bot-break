import {
  VoiceConfigResponseSchema,
  type IceCandidatePayload,
  type ServerMessage,
  type VoicePeer,
} from '@bot-break/shared';
import { t, translateServerError } from './i18n.js';
import type { BotBreakWsClient } from './wsClient.js';

const FALLBACK_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

const VAD_INTERVAL_MS = 120;
const VAD_RMS_THRESHOLD = 0.018;
const VAD_HOLD_MS = 300;

export type VoiceJoinMode = 'mic_and_speakers' | 'tv_speakers' | 'phone_mic_only';

interface PeerConnEntry {
  pc: RTCPeerConnection;
  pendingIce: IceCandidatePayload[];
  audioEl?: HTMLAudioElement;
}

export interface VoiceClientState {
  readonly joined: boolean;
  readonly connecting: boolean;
  readonly mode: VoiceJoinMode;
  readonly selfPeerId: string | null;
  readonly peers: readonly VoicePeer[];
  readonly locallyMutedPeerIds: readonly string[];
  readonly muted: boolean;
  readonly listenOnly: boolean;
  readonly deafened: boolean;
  readonly speaking: boolean;
  readonly notice: string | null;
}

export class VoiceClient {
  private readonly ws: BotBreakWsClient;
  private readonly listeners = new Set<() => void>();

  private joined = false;
  private connecting = false;
  private mode: VoiceJoinMode = 'mic_and_speakers';
  private selfPeerId: string | null = null;
  private peers: VoicePeer[] = [];
  private readonly locallyMutedPeers = new Set<string>();
  private readonly autoMutedPeers = new Set<string>();
  private muted = false;
  private listenOnly = false;
  private deafened = false;
  private speaking = false;
  private notice: string | null = null;
  private joinedLabel: string | undefined;

  private iceServers: RTCIceServer[] = FALLBACK_ICE_SERVERS;
  private iceConfigPromise: Promise<RTCIceServer[]> | null = null;

  private localStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private vadTimer: number | null = null;
  private lastLoudMs = 0;

  private readonly peerEntries = new Map<string, PeerConnEntry>();
  private audioHostEl: HTMLElement | null = null;

  constructor(ws: BotBreakWsClient) {
    this.ws = ws;
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  getState(): VoiceClientState {
    return {
      joined: this.joined,
      connecting: this.connecting,
      mode: this.mode,
      selfPeerId: this.selfPeerId,
      peers: this.peers,
      locallyMutedPeerIds: [...this.locallyMutedPeers],
      muted: this.muted,
      listenOnly: this.listenOnly,
      deafened: this.deafened,
      speaking: this.speaking,
      notice: this.notice,
    };
  }

  private notify(): void {
    for (const cb of this.listeners) {
      cb();
    }
  }

  private loadIceServers(): Promise<RTCIceServer[]> {
    if (!this.iceConfigPromise) {
      this.iceConfigPromise = fetch('/api/voice/config')
        .then(async (res) => {
          if (!res.ok) return FALLBACK_ICE_SERVERS;
          const parsed = VoiceConfigResponseSchema.safeParse(await res.json());
          if (parsed.success && parsed.data.iceServers.length > 0) {
            return parsed.data.iceServers as RTCIceServer[];
          }
          return FALLBACK_ICE_SERVERS;
        })
        .catch(() => FALLBACK_ICE_SERVERS)
        .then((servers) => {
          this.iceServers = servers;
          return servers;
        });
    }
    return this.iceConfigPromise;
  }

  async join(label?: string, mode: VoiceJoinMode = 'mic_and_speakers'): Promise<void> {
    if (this.joined || this.connecting) return;
    if (typeof RTCPeerConnection === 'undefined') {
      this.notice = t('voice.errUnsupported');
      this.notify();
      return;
    }

    this.connecting = true;
    this.mode = mode;
    this.notice = null;
    this.joinedLabel = label;
    this.ensureAudioHost();
    this.notify();

    if (mode === 'tv_speakers') {
      await this.loadIceServers();
      if (!this.connecting) return;
      this.localStream = null;
      this.listenOnly = true;
      this.muted = true;
      this.deafened = false;
      this.notice = null;
    } else {
      const micAttempt = await this.acquireMicrophone();
      if (!this.connecting) {
        // User left/disposed while awaiting permission
        this.stopStream(micAttempt.stream);
        return;
      }

      await this.loadIceServers();
      if (!this.connecting) {
        this.stopStream(micAttempt.stream);
        return;
      }

      this.deafened = mode === 'phone_mic_only';
      if (micAttempt.stream) {
        this.localStream = micAttempt.stream;
        this.listenOnly = false;
        this.muted = false;
        this.startVad(micAttempt.stream);
      } else {
        this.localStream = null;
        this.listenOnly = true;
        this.muted = true;
        this.notice = micAttempt.notice;
      }
    }

    this.joined = true;
    this.connecting = false;
    this.ws.send({
      type: 'voice_join',
      label: this.joinedLabel,
      muted: this.muted,
      listenOnly: this.listenOnly || undefined,
    });
    this.notify();
  }

  async retryMic(): Promise<void> {
    if (!this.joined || !this.listenOnly) return;
    const micAttempt = await this.acquireMicrophone();
    if (!this.joined) {
      this.stopStream(micAttempt.stream);
      return;
    }
    if (!micAttempt.stream) {
      this.notice = micAttempt.notice;
      this.notify();
      return;
    }

    this.stopVad();
    this.stopStream(this.localStream);
    this.localStream = micAttempt.stream;
    this.listenOnly = false;
    this.muted = false;
    this.speaking = false;
    this.notice = null;
    this.startVad(micAttempt.stream);

    // Cleanly reset mesh peer connections so m-lines renegotiate as sendrecv
    this.closeAllPeerConnections();
    this.selfPeerId = null;
    this.ws.send({ type: 'voice_leave' });
    this.ws.send({
      type: 'voice_join',
      label: this.joinedLabel,
      muted: false,
      listenOnly: false,
    });
    this.notify();
  }

  toggleMute(): void {
    if (!this.joined || this.listenOnly) return;
    this.muted = !this.muted;
    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        track.enabled = !this.muted;
      }
    }
    if (this.muted) {
      this.speaking = false;
    }
    if (this.selfPeerId) {
      this.peers = this.peers.map((p) =>
        p.peerId === this.selfPeerId
          ? { ...p, muted: this.muted, speaking: this.speaking }
          : p
      );
    }
    this.ws.send({
      type: 'voice_state',
      muted: this.muted,
      speaking: this.speaking,
    });
    this.notify();
  }

  toggleDeafen(): void {
    this.deafened = !this.deafened;
    for (const [peerId, entry] of this.peerEntries.entries()) {
      if (entry.audioEl) {
        entry.audioEl.muted = this.deafened || this.locallyMutedPeers.has(peerId);
      }
    }
    this.notify();
  }

  toggleLocalPeerMute(peerId: string): void {
    if (this.locallyMutedPeers.has(peerId)) {
      this.locallyMutedPeers.delete(peerId);
    } else {
      this.locallyMutedPeers.add(peerId);
    }
    const entry = this.peerEntries.get(peerId);
    if (entry?.audioEl) {
      entry.audioEl.muted = this.deafened || this.locallyMutedPeers.has(peerId);
    }
    this.notify();
  }

  leave(): void {
    const wasActive = this.joined || this.connecting;
    this.connecting = false;
    this.joined = false;
    this.mode = 'mic_and_speakers';
    const prevSelf = this.selfPeerId;
    this.selfPeerId = null;
    this.muted = false;
    this.listenOnly = false;
    this.deafened = false;
    this.speaking = false;
    this.notice = null;
    this.locallyMutedPeers.clear();
    this.autoMutedPeers.clear();

    this.stopVad();
    this.stopStream(this.localStream);
    this.localStream = null;
    this.closeAllPeerConnections();

    if (prevSelf) {
      this.peers = this.peers.filter((p) => p.peerId !== prevSelf);
    }

    if (wasActive) {
      this.ws.send({ type: 'voice_leave' });
    }
    this.notify();
  }

  handleWsReconnect(label?: string): void {
    if (label) this.joinedLabel = label;
    this.closeAllPeerConnections();
    this.selfPeerId = null;
    if (this.joined) {
      this.ws.send({
        type: 'voice_join',
        label: this.joinedLabel,
        muted: this.muted,
        listenOnly: this.listenOnly || undefined,
      });
    }
  }

  handleServerMessage(msg: ServerMessage): void {
    switch (msg.type) {
      case 'voice_joined': {
        this.selfPeerId = msg.peerId;
        this.peers = msg.peers;
        this.joined = true;
        this.connecting = false;
        this.reconcilePeers();
        this.notify();
        break;
      }
      case 'voice_peers': {
        this.peers = msg.peers;
        if (this.joined && this.selfPeerId) {
          this.reconcilePeers();
        }
        this.notify();
        break;
      }
      case 'voice_signal': {
        if (!this.joined || !this.selfPeerId) return;
        if (msg.fromPeerId === this.selfPeerId) return;
        void this.handleSignal(msg.fromPeerId, msg.signalType, msg.sdp, msg.candidate);
        break;
      }
      case 'error': {
        if ((msg.code === 'VOICE_FULL' || msg.code === 'NO_ROOM') && (this.connecting || this.joined)) {
          this.connecting = false;
          this.joined = false;
          this.selfPeerId = null;
          this.speaking = false;
          this.stopVad();
          this.stopStream(this.localStream);
          this.localStream = null;
          this.closeAllPeerConnections();
          this.notice = translateServerError(msg.code, msg.message);
          this.notify();
        }
        break;
      }
    }
  }

  dispose(): void {
    this.leave();
    this.audioHostEl?.remove();
    this.audioHostEl = null;
    this.listeners.clear();
  }

  private async acquireMicrophone(): Promise<{
    stream: MediaStream | null;
    notice: string | null;
  }> {
    if (!navigator.mediaDevices?.getUserMedia) {
      const notice =
        typeof window !== 'undefined' && !window.isSecureContext
          ? t('voice.noticeHttps')
          : t('voice.noticeNoMic');
      return { stream: null, notice };
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      return { stream, notice: null };
    } catch (err) {
      const errName =
        err && typeof err === 'object' && 'name' in err
          ? String((err as { name: unknown }).name)
          : '';
      if (typeof window !== 'undefined' && !window.isSecureContext) {
        return { stream: null, notice: t('voice.noticeHttps') };
      }
      if (
        errName === 'NotAllowedError' ||
        errName === 'PermissionDeniedError' ||
        errName === 'SecurityError'
      ) {
        return { stream: null, notice: t('voice.noticeDenied') };
      }
      if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        return { stream: null, notice: t('voice.noticeNoMic') };
      }
      return { stream: null, notice: t('voice.noticeListenOnly') };
    }
  }

  private startVad(stream: MediaStream): void {
    this.stopVad();
    try {
      const AudioCtor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) return;
      const ctx = new AudioCtor();
      this.audioCtx = ctx;
      void ctx.resume().catch(() => {});

      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.4;
      source.connect(analyser);

      const samples = new Float32Array(analyser.fftSize);
      this.vadTimer = window.setInterval(() => {
        if (!this.joined || this.listenOnly || this.muted) {
          this.setSpeaking(false);
          return;
        }
        analyser.getFloatTimeDomainData(samples);
        let sumSq = 0;
        for (let i = 0; i < samples.length; i++) {
          sumSq += samples[i] * samples[i];
        }
        const rms = Math.sqrt(sumSq / samples.length);
        const now = performance.now();
        if (rms > VAD_RMS_THRESHOLD) {
          this.lastLoudMs = now;
        }
        const nextSpeaking = now - this.lastLoudMs < VAD_HOLD_MS;
        this.setSpeaking(nextSpeaking);
      }, VAD_INTERVAL_MS);
    } catch {
      // Ignore AudioContext failure; voice transmission still works without speaking indicator
    }
  }

  private setSpeaking(next: boolean): void {
    if (this.speaking === next) return;
    this.speaking = next;
    if (this.selfPeerId) {
      this.peers = this.peers.map((p) =>
        p.peerId === this.selfPeerId ? { ...p, speaking: next } : p
      );
    }
    if (this.joined) {
      this.ws.send({ type: 'voice_state', speaking: next });
    }
    this.notify();
  }

  private stopVad(): void {
    if (this.vadTimer !== null) {
      window.clearInterval(this.vadTimer);
      this.vadTimer = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.speaking = false;
  }

  private stopStream(stream: MediaStream | null): void {
    if (!stream) return;
    for (const track of stream.getTracks()) {
      track.stop();
    }
  }

  private ensureAudioHost(): HTMLElement {
    if (!this.audioHostEl) {
      const host = document.createElement('div');
      host.dataset.bbVoiceAudio = '1';
      host.style.display = 'none';
      document.body.appendChild(host);
      this.audioHostEl = host;
    }
    return this.audioHostEl;
  }

  private reconcilePeers(): void {
    if (!this.selfPeerId) return;
    const remoteIds = new Set<string>();
    for (const p of this.peers) {
      if (p.peerId !== this.selfPeerId) {
        remoteIds.add(p.peerId);
        // Auto-mute phones paired to this TV/Display once to prevent room feedback/echo
        if (p.pairedDisplayId === this.selfPeerId && !this.autoMutedPeers.has(p.peerId)) {
          this.autoMutedPeers.add(p.peerId);
          this.locallyMutedPeers.add(p.peerId);
          const existing = this.peerEntries.get(p.peerId);
          if (existing?.audioEl) {
            existing.audioEl.muted = true;
          }
        }
      }
    }

    for (const existingId of [...this.peerEntries.keys()]) {
      if (!remoteIds.has(existingId)) {
        this.closePeer(existingId);
      }
    }

    for (const remoteId of remoteIds) {
      if (!this.peerEntries.has(remoteId)) {
        const entry = this.createPeerEntry(remoteId);
        // Lexicographically greater peerId initiates offer to avoid WebRTC glare
        if (this.selfPeerId > remoteId) {
          void this.initiateOffer(remoteId, entry);
        }
      }
    }
  }

  private createPeerEntry(remotePeerId: string): PeerConnEntry {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    const entry: PeerConnEntry = { pc, pendingIce: [] };
    this.peerEntries.set(remotePeerId, entry);

    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        pc.addTrack(track, this.localStream);
      }
    } else {
      pc.addTransceiver('audio', { direction: 'recvonly' });
    }

    pc.onicecandidate = (ev) => {
      if (!ev.candidate) return;
      this.ws.send({
        type: 'voice_signal',
        toPeerId: remotePeerId,
        signalType: 'ice',
        candidate: {
          candidate: ev.candidate.candidate,
          sdpMid: ev.candidate.sdpMid,
          sdpMLineIndex: ev.candidate.sdpMLineIndex,
          usernameFragment: ev.candidate.usernameFragment,
        },
      });
    };

    pc.ontrack = (ev) => {
      const stream = ev.streams[0] ?? new MediaStream([ev.track]);
      this.attachRemoteAudio(remotePeerId, entry, stream);
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        this.closePeer(remotePeerId);
      }
    };

    return entry;
  }

  private async initiateOffer(remotePeerId: string, entry: PeerConnEntry): Promise<void> {
    try {
      const offer = await entry.pc.createOffer();
      if (this.peerEntries.get(remotePeerId) !== entry) return;
      await entry.pc.setLocalDescription(offer);
      if (!offer.sdp) return;
      this.ws.send({
        type: 'voice_signal',
        toPeerId: remotePeerId,
        signalType: 'offer',
        sdp: offer.sdp,
      });
    } catch {
      // Ignore transient WebRTC negotiation error if peer disconnected mid-handshake
    }
  }

  private async handleSignal(
    fromPeerId: string,
    signalType: 'offer' | 'answer' | 'ice',
    sdp?: string,
    candidate?: IceCandidatePayload
  ): Promise<void> {
    let entry = this.peerEntries.get(fromPeerId);
    if (!entry) {
      if (signalType !== 'offer') return;
      entry = this.createPeerEntry(fromPeerId);
    }

    try {
      if (signalType === 'offer' && sdp) {
        await entry.pc.setRemoteDescription({ type: 'offer', sdp });
        await this.flushIceCandidates(entry);
        const answer = await entry.pc.createAnswer();
        if (this.peerEntries.get(fromPeerId) !== entry) return;
        await entry.pc.setLocalDescription(answer);
        if (answer.sdp) {
          this.ws.send({
            type: 'voice_signal',
            toPeerId: fromPeerId,
            signalType: 'answer',
            sdp: answer.sdp,
          });
        }
      } else if (signalType === 'answer' && sdp) {
        await entry.pc.setRemoteDescription({ type: 'answer', sdp });
        await this.flushIceCandidates(entry);
      } else if (signalType === 'ice' && candidate) {
        if (!entry.pc.remoteDescription) {
          entry.pendingIce.push(candidate);
        } else {
          await entry.pc.addIceCandidate(candidate).catch(() => {});
        }
      }
    } catch {
      // Ignore stale SDP/ICE race
    }
  }

  private async flushIceCandidates(entry: PeerConnEntry): Promise<void> {
    if (entry.pendingIce.length === 0) return;
    const queued = entry.pendingIce.splice(0, entry.pendingIce.length);
    for (const c of queued) {
      await entry.pc.addIceCandidate(c).catch(() => {});
    }
  }

  private attachRemoteAudio(
    remotePeerId: string,
    entry: PeerConnEntry,
    stream: MediaStream
  ): void {
    const host = this.ensureAudioHost();
    let audio = entry.audioEl;
    if (!audio) {
      audio = document.createElement('audio');
      audio.autoplay = true;
      audio.setAttribute('playsinline', '');
      audio.dataset.peerId = remotePeerId;
      host.appendChild(audio);
      entry.audioEl = audio;
    }
    audio.muted = this.deafened || this.locallyMutedPeers.has(remotePeerId);
    audio.srcObject = stream;
    void audio.play().catch(() => {});
  }

  private closePeer(peerId: string): void {
    const entry = this.peerEntries.get(peerId);
    if (!entry) return;
    this.peerEntries.delete(peerId);
    try {
      entry.pc.close();
    } catch {
      // ignore
    }
    if (entry.audioEl) {
      entry.audioEl.srcObject = null;
      entry.audioEl.remove();
    }
  }

  private closeAllPeerConnections(): void {
    for (const peerId of [...this.peerEntries.keys()]) {
      this.closePeer(peerId);
    }
  }
}
