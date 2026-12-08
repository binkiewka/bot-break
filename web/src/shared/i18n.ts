import {
  ARENA_CONFIGS,
  type ArenaId,
  type StageEvent,
  type StageEventKind,
} from '@bot-break/shared';

export type Locale = 'en' | 'pl';

const STORAGE_KEY = 'bb_lang';
let currentLocale: Locale = 'en';

export function detectLocale(): Locale {
  if (typeof window !== 'undefined') {
    const param = new URLSearchParams(window.location.search).get('lang');
    if (param === 'pl' || param === 'en') {
      return param;
    }
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'pl' || saved === 'en') {
        return saved;
      }
    } catch {
      // ignore storage access issues
    }
  }
  if (typeof navigator !== 'undefined') {
    const langs = [...(navigator.languages ?? []), navigator.language ?? ''];
    for (const raw of langs) {
      const lower = raw.trim().toLowerCase();
      if (!lower) continue;
      if (lower === 'pl' || lower.startsWith('pl-')) return 'pl';
      if (lower === 'en' || lower.startsWith('en-')) return 'en';
    }
  }
  return 'en';
}

export function initLocale(): Locale {
  currentLocale = detectLocale();
  if (typeof document !== 'undefined') {
    document.documentElement.lang = currentLocale;
  }
  return currentLocale;
}

export function getLocale(): Locale {
  return currentLocale;
}

export function setLocale(next: Locale): void {
  currentLocale = next;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = next;
  }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
    const url = new URL(window.location.href);
    if (url.searchParams.has('lang')) {
      url.searchParams.set('lang', next);
      window.history.replaceState({}, '', url.toString());
    }
  }
}

export function toggleLocale(): void {
  const next: Locale = currentLocale === 'pl' ? 'en' : 'pl';
  setLocale(next);
  if (typeof window !== 'undefined') {
    window.location.reload();
  }
}

const MESSAGES = {
  en: {
    'disp.settings': 'Shift controls',
    'disp.dispatch': 'DISPATCH CONTROL / NIGHT DIVISION',
    'disp.dispatchDepot': 'DEPOT CONVEYORS',
    'disp.dispatchRange': 'POP-UP RANGE',
    'disp.welcome': 'Small bots. Big recall energy.',
    'disp.brief': 'Tag rogue deliveries. Spare the cleaner and the cat.',
    'disp.briefRange': 'Hit pop-up cutouts & flying clays. Spare friendlies and the mascot.',
    'disp.report': 'END OF SHIFT REPORT',
    'disp.reportNote': 'Filed by Dispatch. Questionable decisions included.',
    'disp.employee': 'Employee of the shift',
    'disp.accuracy': 'Accuracy',
    'disp.recalls': 'Recalls',
    'disp.cleanRecord': 'Clean record',
    'disp.cleanRecordNote': 'No cleaner or cat incidents. HR approves.',
    'disp.incidents': 'Incident report',
    'disp.incidentsNote': 'Cleaner: {cleaner} · Cat: {cat}',
    'disp.runnerLabel': 'RECALL',
    'disp.cleanerLabel': 'PROTECT',
    'disp.status': 'DEPOT SYSTEMS ONLINE',
    'title.display': 'Display | BOT BREAK',
    'title.controller': 'Controller | BOT BREAK',
    'title.invite': 'Join Room {code} | BOT BREAK',

    'lang.toggleBtn': 'PL',
    'lang.toggleTitle': 'Przełącz na polski',

    'disp.paDefault': 'PA: Everything is under control.',
    'disp.paPrefix': 'PA: {text}',
    'disp.paNotice': 'PA Notice: {text}',
    'disp.room': 'ROOM',
    'disp.waveWarmup': 'WARM-UP',
    'disp.waveStarting': 'STARTING',
    'disp.waveSolo': 'SOLO · W{wave}',
    'disp.waveTour': 'TOUR {stage}/{total} · W{wave}',
    'disp.wavePlay': 'WAVE {wave}/3',
    'disp.waveSoloDone': 'SOLO DONE',
    'disp.waveResults': 'RESULTS',

    'disp.playMouse': 'Play with Mouse',
    'disp.mouseActive': 'Mouse Active ({color})',
    'disp.copyInvite': 'Copy Invite',
    'disp.copied': 'Copied!',
    'disp.reducedFx': 'Reduced FX',
    'disp.soundOn': 'Sound On',
    'disp.muted': 'Muted',
    'disp.fullscreen': 'Fullscreen',
    'disp.phoneQr': 'Phone QR',

    'disp.warmupHeading': 'Warm-Up · Pick Arena & Ready Up',
    'disp.themeDepot': '⚙ Depot Conveyors (6)',
    'disp.themeRange': '🎯 Pop-Up Range (6)',
    'disp.readySummary': '{ready}/{connected} ready',
    'disp.twist': 'Twist: {text}',
    'disp.star': 'Star: {text}',
    'disp.legendRunner': 'Runner +1',
    'disp.legendSkipper': 'Skipper +2',
    'disp.legendDrone': 'Drone +2',
    'disp.legendArmored': 'Armored +3 (2x)',
    'disp.legendGold': 'Gold +3',
    'disp.legendCleaner': 'Cleaner −1',
    'disp.legendCat': 'Cat −2',
    'disp.legendEmp': 'Battery EMP',
    'disp.legendBoost': 'Boosts: 2× · Magnet · Freeze · ?',
    'disp.legendRangeBullseye': 'Bullseye +1',
    'disp.legendRangeSpeed': 'Quick-Peek +2',
    'disp.legendRangeClay': 'Clay +2',
    'disp.legendRangeArmored': 'Plate +3 (2x)',
    'disp.legendRangeGold': 'Trophy +3',
    'disp.legendRangeCivilian': 'Friendly −1',
    'disp.legendRangeMascot': 'Mascot −2',
    'disp.legendRangeBomb': 'Bomb JAM',

    'disp.startReady': 'Start Match ({count} Ready)',
    'disp.startNeed2': 'Start Match (Need 2 Ready)',
    'disp.loadingArenaBtn': 'Loading Arena…',
    'disp.soloBtn': 'Solo Practice',
    'disp.tourToggle': '{total}-Shift Tour: {state}',
    'disp.phonesOnlyToggle': 'Phones Only: {state}',
    'disp.stateOn': 'On',
    'disp.stateOff': 'Off',
    'disp.pairPhoneBtn': 'Approve-Pair QR',
    'disp.pairPhoneTitle':
      'Optional single-use 5-min QR with display confirmation. Normal players can scan the main Phone QR anytime.',

    'disp.countdownSub':
      'Recall bots & drones · Spare Cleaner #04, Depot Cat & EMP Batteries!',
    'disp.countdownSubRange':
      'Hit pop-up targets & clays · Spare Friendly Cutouts, Mascots & Bombs!',
    'disp.shiftComplete': 'Shift Complete',
    'disp.shiftXComplete': 'Shift {stage}/{total} Complete',
    'disp.tourComplete': '🏆 {total}-Shift Tournament Complete',
    'disp.nextShift': 'Next Shift → {name}',
    'disp.loadingNextShift': 'Loading {name}…',
    'disp.rematch': 'Rematch',
    'disp.backWarmup': 'Back to Warm-Up',
    'disp.shiftTourRow': 'Shift {score} · Tour {tour}',

    'disp.qrLobbyTitle': 'Join on your phone',
    'disp.qrPairTitle': 'Single-Use Pair QR (5 min)',
    'disp.qrNoInstall': 'No install',
    'disp.qrScanOrVisit': 'Scan QR or visit:',

    'disp.pairDialogTitle': 'Confirm Phone Pairing',
    'disp.pairDialogBody': '"{nick}" ({mode}) wants to pair to this display. Allow?',
    'disp.pairDecline': 'Decline',
    'disp.pairApprove': 'Approve Seat',

    'disp.hudWaiting': 'Waiting for players — scan QR or click Play with Mouse',
    'disp.hudReady': 'READY',
    'disp.hudCalibrating': 'CALIBRATING',
    'disp.hudLost': 'LOST',
    'disp.deskMouseNick': 'Desk Mouse',

    'vfx.crackedPractice': 'CRACKED!',
    'vfx.crack1Left': 'CRACK! 1 LEFT',
    'vfx.careful': 'CAREFUL!',
    'vfx.meowDelta': 'MEOW! {delta}',
    'vfx.zap': 'ZAP!',
    'vfx.empJam': 'EMP JAM! 1.5s',
    'vfx.ok': 'OK!',
    'vfx.jammed': 'JAMMED!',
    'vfx.taken': 'TAKEN',

    'canvas.loading': 'Loading Arena Assets…',
    'canvas.failed': 'Arena could not load. Check your connection, then retry.',
    'canvas.retry': 'Retry loading',
    'disp.connectionStale': 'Connection interrupted — waiting for the server…',
    'disp.connectionRestored': 'Connection restored.',
    'disp.serverFullTitle': 'Live server is at capacity',
    'disp.serverFullBody': 'All active demo rooms are currently in use. Please try again in a moment.',
    'disp.rateLimitedTitle': 'Too many requests',
    'disp.rateLimitedBody': 'You started several rooms quickly from this network. Wait a moment and try again.',
    'disp.idleExpiredTitle': 'Room closed due to inactivity',
    'disp.idleExpiredBody': 'Inactive rooms are automatically released so other players can join.',
    'disp.createFailedTitle': 'Could not start a room',
    'disp.createFailedBody': 'The server could not create a room right now. Check your connection and try again.',
    'disp.retryRoom': 'Try Again',
    'disp.newRoom': 'Start New Room',
    'canvas.testTarget': 'TEST TARGET',

    'ctrl.header': 'CONTROLLER',
    'ctrl.connecting': 'Connecting…',
    'ctrl.live': 'Live',
    'ctrl.reconnecting': 'Reconnecting…',
    'ctrl.roomLabel': 'Room {code} · {color}',
    'ctrl.phaseWarmup': 'WARM-UP',
    'ctrl.phaseReady': 'READY!',
    'ctrl.phaseTour': 'T{stage} · W{wave}',
    'ctrl.phaseWave': 'WAVE {wave}',
    'ctrl.phaseResults': 'RESULTS',

    'ctrl.joinTitleClockIn': 'Clock In to the Depot',
    'ctrl.joinTitlePair': 'Pair Phone to Display',
    'ctrl.joinDescClockIn': 'Enter the 4-letter room code shown on the big screen.',
    'ctrl.joinDescPair':
      'Choose your nickname and tap Pair Phone—then confirm on that display.',
    'ctrl.roomCodeLabel': 'Room Code',
    'ctrl.roomPlaceholder': 'e.g. K7PM',
    'ctrl.nickLabel': 'Nickname',
    'ctrl.joinBtnClockIn': 'Join Depot Shift',
    'ctrl.joinBtnPair': 'Pair Phone',
    'ctrl.joinBtnWaiting': 'Waiting for Display…',
    'ctrl.errInvalidCode': 'Please enter a 4-character room code.',
    'ctrl.errPairFallback':
      'Pair QR expired — tap "Join Depot Shift" below to enter Room {code} directly!',

    'ctrl.modeMotion': 'Phone Motion',
    'ctrl.modeTrackpad': 'Trackpad',
    'ctrl.motionSteps':
      '1) Enable sensors · 2) Point comfortably at screen centre · 3) Tap <strong>Calibrate & Play</strong> to turn your screen into a giant trigger!',
    'ctrl.enableMotion': 'Enable Motion',
    'ctrl.calibratePlay': 'Calibrate & Play',
    'ctrl.switchTrackpad': 'Switch to Trackpad',
    'ctrl.checkingSensors': 'Checking motion sensors…',
    'ctrl.trackpadPrompt': 'Slide thumb here to aim',
    'ctrl.trackpadSub': 'Tap TAG below when your marker is over a bot',
    'ctrl.tag': 'TAG',
    'ctrl.trackpadReady': 'Trackpad ready',
    'ctrl.markReady': 'Mark Ready',
    'ctrl.readyCheck': 'Ready ✓',
    'ctrl.tapReady': 'Tap Ready',
    'ctrl.sensitivity': 'Sensitivity:',
    'ctrl.haptics': 'Haptics: {state}',
    'ctrl.wakeAwake': 'Keep Screen Awake',
    'ctrl.wakeOn': 'Screen Awake: On',
    'ctrl.wakeUnsupported': 'Keep Awake (Unsupported)',
    'ctrl.wakeBlocked': 'Keep Awake (Blocked)',

    'ctrl.tapAnywhere': 'TAP ANYWHERE TO TAG',
    'ctrl.triggerDefault': 'Aim at rogue bots · Avoid Cleaner #04!',
    'ctrl.recenter': 'Re-Centre',
    'ctrl.recenteredMsg': 'Re-centred! Keep pointing at bots.',
    'ctrl.backSetup': 'Setup / Trackpad',

    'ctrl.resComplete': 'Shift Complete',
    'ctrl.resWait': 'Waiting for host to start Rematch…',
    'ctrl.resPts': '{score} pts',
    'ctrl.resPt': '{score} pt',
    'ctrl.resTour': '{score} pts · Tour {tour}',

    'ctrl.fbMiss': 'Missed — keep aiming!',
    'ctrl.fbJammed': '⚡ EMP JAMMED! Wait a moment…',
    'ctrl.fbPracticeCrack': 'Cracked armor! Hit again!',
    'ctrl.fbPracticeHit': 'Nice practice hit!',
    'ctrl.fbCracked': 'CRACKED ARMOR! Hit again for +3!',
    'ctrl.fbCleaner': 'Oops! Leave Cleaner #04 alone! (-1)',
    'ctrl.fbCat': "MEOW! Don't zap Depot Cat! (-2)",
    'ctrl.fbEmp': '⚡ EMP SURGE! Trigger jammed 1.5s!',
    'ctrl.fbGold': 'PRIORITY GOLD RETURN! +{delta}',
    'ctrl.fbArmored': 'SMASHED ARMORED CRATE! +{delta}',
    'ctrl.fbDrone': 'Downed Hover Drone! +{delta}',
    'ctrl.fbOrb': 'Tagged Holo-Sphere! +{delta}',
    'ctrl.fbCryo': 'Tagged Frost Glider! +{delta}',
    'ctrl.fbForge': 'Tagged Magma Hopper! +{delta}',
    'ctrl.fbSprout': 'Tagged Planter-Bot! +{delta}',
    'ctrl.fbSkipper': 'Tagged Skipper! +{delta}',
    'ctrl.fbRunner': 'Recalled Runner! +{delta}',
    'ctrl.fbRangeBullseye': 'Bullseye hit! +{delta}',
    'ctrl.fbRangeDuck': 'Knocked down Tin Duck! +{delta}',
    'ctrl.fbRangeOutlaw': 'Dropped Outlaw cutout! +{delta}',
    'ctrl.fbRangeArmored': 'SHATTERED STEEL PLATE! +{delta}',
    'ctrl.fbRangeClay': 'PULL! Clay Pigeon +{delta}',
    'ctrl.fbRangeGold': 'GOLDEN TROPHY SHOT! +{delta}',
    'ctrl.fbRangeGhost': 'Busted Phantom target! +{delta}',
    'ctrl.fbRangePirate': 'Downed Corsair Board! +{delta}',
    'ctrl.fbRangeHolo': 'Tagged Holo-Reticle! +{delta}',
    'ctrl.fbRangeCivilian': 'Whoa! Friendly Cutout! (-1)',
    'ctrl.fbRangeMascot': 'Oops! Spare the Mascot! (-2)',
    'ctrl.fbRangeBomb': '💥 FLASH BOMB! Trigger jammed 1.5s!',
    'ctrl.fbTaken': 'Already recalled by a teammate!',
    'ctrl.fbCooldown': 'Pulse recharging…',
    'ctrl.empMain': '⚡ EMP JAMMED!',
    'ctrl.empTag': '⚡ JAMMED!',

    'motion.unavailable':
      'Motion sensors are unavailable in this browser. Switch to Trackpad.',
    'motion.https':
      'Motion sensors require a trusted HTTPS connection (browsers block sensors on HTTP or untrusted self-signed certificates). Use Trackpad below or launch with trusted HTTPS.',
    'motion.noData':
      'No motion sensor data received. Check Brave Shields / Site Settings -> Motion sensors -> Allow, or switch to Trackpad.',
    'motion.deniedIos':
      'Motion permission was denied. On iOS, Motion requires a trusted HTTPS certificate and Safari permission—switch to Trackpad or open over trusted HTTPS.',
    'motion.deniedOther':
      'Motion permission was blocked by your browser. Tap the Brave Shields (lion) or site settings icon in the address bar -> Permissions -> Motion sensors -> Allow (and use a trusted HTTPS URL), or switch to Trackpad.',

    'inv.heading': 'Shift Invite: Room {code}',
    'inv.checking': 'Checking depot status…',
    'inv.playMouse': 'Play with Mouse on This PC',
    'inv.openPair': 'Open Display & Pair My Phone',
    'inv.watchDisplay': 'Watch on This Display',
    'inv.usePhone': 'Use This Device as Phone Controller',
    'inv.expired': 'This room code has expired or does not exist.',
    'inv.rateLimited': 'Too many requests from your network. Please wait a moment and reload.',
    'inv.status':
      '{count} of {max} seats filled{phones}. Choose how you want to join:',
    'inv.phonesOnlySuffix': ' · Phones Only',
    'inv.unreachable': 'Unable to reach the Bot Break server.',

    'voice.btnOff': '🎙 Voice',
    'voice.btnCount': '🎙 Voice ({count})',
    'voice.btnLive': '🎙 Live ({count})',
    'voice.btnMuted': '🔇 Muted ({count})',
    'voice.btnListen': '🎧 Listen ({count})',
    'voice.btnTv': '🔊 TV ({count})',
    'voice.title': 'In-Game Voice Chat',
    'voice.optHint':
      'Optional for remote players — local couch phones do not need voice.',
    'voice.optHintDisplay':
      'Hear remote players on this TV, or mute local phones below to avoid echo.',
    'voice.optHintController':
      'Use your phone as a mic while chat voices play on the TV, or enable phone audio for remote play.',
    'voice.joinBtn': 'Join Voice',
    'voice.joinTvBtn': '🔊 TV Speakers (Hear)',
    'voice.joinPcMicBtn': '🎙 + PC Mic',
    'voice.joinPhoneMicBtn': '🎙 Phone Mic (Audio on TV)',
    'voice.joinPhoneBothBtn': '🎧 Mic + Phone Audio',
    'voice.connecting': 'Connecting…',
    'voice.leaveBtn': 'Leave',
    'voice.muteBtn': 'Mute Mic',
    'voice.unmuteBtn': 'Unmute Mic',
    'voice.retryMicBtn': 'Enable Mic',
    'voice.speakersOn': 'Speakers: On',
    'voice.speakersOff': 'Speakers: Off',
    'voice.phoneAudioOn': 'Phone Audio: On',
    'voice.phoneAudioOff': 'Phone Audio: Off',
    'voice.statusOff': 'Off',
    'voice.statusLive': 'Live',
    'voice.statusMuted': 'Muted',
    'voice.statusListen': 'Listen-Only',
    'voice.statusTvSpeakers': 'TV Speakers',
    'voice.statusPhoneMicTv': 'Mic Live · TV Audio',
    'voice.emptyPeers': 'Nobody in voice yet.',
    'voice.peerYou': '(you)',
    'voice.kindDisplay': 'Screen',
    'voice.kindController': 'Phone',
    'voice.hostScreenLabel': 'Host Screen',
    'voice.remoteScreenLabel': 'Remote Screen',
    'voice.localMuteTitle': 'Mute on this TV (prevents echo for local phone mic)',
    'voice.localUnmuteTitle': 'Unmute on this TV',
    'voice.localMutedBadge': 'Muted here',
    'voice.noticeHttps':
      'Mic requires HTTPS — connected in Listen-Only mode so you can still hear remote players.',
    'voice.noticeDenied':
      'Mic permission blocked — connected in Listen-Only mode. Allow microphone access or tap Enable Mic to talk.',
    'voice.noticeNoMic':
      'No microphone found — connected in Listen-Only mode so you can still hear teammates.',
    'voice.noticeListenOnly':
      'Connected in Listen-Only mode. Tap Enable Mic if you connect a microphone.',
    'voice.errUnsupported': 'WebRTC voice chat is not supported in this browser.',
    'voice.triggerMute': '🎙 Mute',
    'voice.triggerUnmute': '🔇 Unmute',
    'voice.triggerListen': '🎧 Listen',
  },
  pl: {
    'disp.settings': 'Panel zmiany',
    'disp.dispatch': 'CENTRALA WYSYŁEK / ZMIANA NOCNA',
    'disp.dispatchDepot': 'MAGAZYN · TAŚMY',
    'disp.dispatchRange': 'STRZELNICA POP-UP',
    'disp.welcome': 'Małe boty. Wielka akcja.',
    'disp.brief': 'Odwołuj zbuntowane dostawy. Oszczędź sprzątacza i kota.',
    'disp.briefRange': 'Trafiaj wyskakujące cele i rzutki. Oszczędź cywili i maskotkę.',
    'disp.report': 'RAPORT KOŃCOWY ZMIANY',
    'disp.reportNote': 'Sporządzony przez centralę. Zawiera wątpliwe decyzje.',
    'disp.employee': 'Pracownik zmiany',
    'disp.accuracy': 'Celność',
    'disp.recalls': 'Odwołania',
    'disp.cleanRecord': 'Czyste konto',
    'disp.cleanRecordNote': 'Sprzątacz i kot bez szwanku. Kadry pochwalają.',
    'disp.incidents': 'Raport incydentów',
    'disp.incidentsNote': 'Sprzątacz: {cleaner} · Kot: {cat}',
    'disp.runnerLabel': 'ODWOŁAJ',
    'disp.cleanerLabel': 'CHROŃ',
    'disp.status': 'SYSTEMY MAGAZYNU AKTYWNE',
    'title.display': 'Ekran | BOT BREAK',
    'title.controller': 'Kontroler | BOT BREAK',
    'title.invite': 'Pokój {code} | BOT BREAK',

    'lang.toggleBtn': 'EN',
    'lang.toggleTitle': 'Switch to English',

    'disp.paDefault': 'Komunikat: Wszystko pod kontrolą.',
    'disp.paPrefix': 'Komunikat: {text}',
    'disp.paNotice': 'Uwaga: {text}',
    'disp.room': 'POKÓJ',
    'disp.waveWarmup': 'ROZGRZEWKA',
    'disp.waveStarting': 'START',
    'disp.waveSolo': 'SOLO · F{wave}',
    'disp.waveTour': 'TURNIEJ {stage}/{total} · F{wave}',
    'disp.wavePlay': 'FALA {wave}/3',
    'disp.waveSoloDone': 'KONIEC SOLO',
    'disp.waveResults': 'WYNIKI',

    'disp.playMouse': 'Graj Myszą',
    'disp.mouseActive': 'Mysz aktywna ({color})',
    'disp.copyInvite': 'Zaproś',
    'disp.copied': 'Skopiowano!',
    'disp.reducedFx': 'Mniej FX',
    'disp.soundOn': 'Dźwięk',
    'disp.muted': 'Wyciszono',
    'disp.fullscreen': 'Pełny ekran',
    'disp.phoneQr': 'Kod QR',

    'disp.warmupHeading': 'Rozgrzewka · Wybierz arenę i gotowość',
    'disp.themeDepot': '⚙ Magazyn · Taśmy (6)',
    'disp.themeRange': '🎯 Strzelnica · Pop-Up (6)',
    'disp.readySummary': 'Gotowi: {ready}/{connected}',
    'disp.twist': 'Zasada: {text}',
    'disp.star': 'Gwiazda: {text}',
    'disp.legendRunner': 'Kurier +1',
    'disp.legendSkipper': 'Skoczek +2',
    'disp.legendDrone': 'Dron +2',
    'disp.legendArmored': 'Opancerzony +3 (2x)',
    'disp.legendGold': 'Złota +3',
    'disp.legendCleaner': 'Sprzątacz −1',
    'disp.legendCat': 'Kot −2',
    'disp.legendEmp': 'Bateria EMP',
    'disp.legendBoost': 'Bonusy: 2× · Magnes · Mróz · ?',
    'disp.legendRangeBullseye': 'Tarcza +1',
    'disp.legendRangeSpeed': 'Szybki Cel +2',
    'disp.legendRangeClay': 'Rzutka +2',
    'disp.legendRangeArmored': 'Pancerz +3 (2x)',
    'disp.legendRangeGold': 'Puchar +3',
    'disp.legendRangeCivilian': 'Cywil −1',
    'disp.legendRangeMascot': 'Maskotka −2',
    'disp.legendRangeBomb': 'Bomba EMP',

    'disp.startReady': 'Start gry ({count} got.)',
    'disp.startNeed2': 'Start gry (min. 2 got.)',
    'disp.loadingArenaBtn': 'Ładowanie areny…',
    'disp.soloBtn': 'Trening Solo',
    'disp.tourToggle': 'Turniej 6: {state}',
    'disp.phonesOnlyToggle': 'Tylko tel.: {state}',
    'disp.stateOn': 'Wł',
    'disp.stateOff': 'Wył',
    'disp.pairPhoneBtn': 'Paruj QR',
    'disp.pairPhoneTitle':
      'Opcjonalny jednorazowy kod QR (5 min) z potwierdzeniem na ekranie. Zwykli gracze mogą zawsze zeskanować główny kod QR.',

    'disp.countdownSub':
      'Strącaj zbuntowane boty i drony · Oszczędź Sprzątacza #04, Kota i Baterie EMP!',
    'disp.countdownSubRange':
      'Trafiaj wyskakujące cele i rzutki · Oszczędź Cywila, Maskotkę i Bomby!',
    'disp.shiftComplete': 'Zmiana zakończona',
    'disp.shiftXComplete': 'Etap {stage}/{total} ukończony',
    'disp.tourComplete': '🏆 Turniej {total}-etapowy ukończony',
    'disp.nextShift': 'Następna arena → {name}',
    'disp.loadingNextShift': 'Ładowanie: {name}…',
    'disp.rematch': 'Rewanż',
    'disp.backWarmup': 'Powrót do rozgrzewki',
    'disp.shiftTourRow': 'Etap {score} · Suma {tour}',

    'disp.qrLobbyTitle': 'Dołącz telefonem',
    'disp.qrPairTitle': 'Jednorazowy kod parowania (5 min)',
    'disp.qrNoInstall': 'Bez instalacji',
    'disp.qrScanOrVisit': 'Zeskanuj QR lub wejdź:',

    'disp.pairDialogTitle': 'Potwierdź parowanie',
    'disp.pairDialogBody': '„{nick}” ({mode}) chce połączyć się z tym ekranem. Pozwolić?',
    'disp.pairDecline': 'Odrzuć',
    'disp.pairApprove': 'Zatwierdź',

    'disp.hudWaiting': 'Oczekiwanie na graczy — zeskanuj QR lub kliknij Graj Myszą',
    'disp.hudReady': 'GOTOWY',
    'disp.hudCalibrating': 'KALIBRACJA',
    'disp.hudLost': 'ROZŁĄCZONO',
    'disp.deskMouseNick': 'Myszka',

    'vfx.crackedPractice': 'PĘKŁO!',
    'vfx.crack1Left': 'PĘKŁO! JESZCZE 1',
    'vfx.careful': 'OSTROŻNIE!',
    'vfx.meowDelta': 'MIAU! {delta}',
    'vfx.zap': 'ZAP!',
    'vfx.empJam': 'EMP! BLOKADA 1,5s',
    'vfx.ok': 'OK!',
    'vfx.jammed': 'ZABLOKOWANY!',
    'vfx.taken': 'ZAJĘTY',

    'canvas.loading': 'Ładowanie zasobów areny…',
    'canvas.failed': 'Nie udało się załadować areny. Sprawdź połączenie i spróbuj ponownie.',
    'canvas.retry': 'Spróbuj ponownie',
    'disp.connectionStale': 'Połączenie przerwane — oczekiwanie na serwer…',
    'disp.connectionRestored': 'Połączenie przywrócone.',
    'disp.serverFullTitle': 'Serwer osiągnął limit pokoi',
    'disp.serverFullBody': 'Wszystkie aktywne pokoje demo są obecnie zajęte. Spróbuj ponownie za chwilę.',
    'disp.rateLimitedTitle': 'Zbyt wiele zapytań',
    'disp.rateLimitedBody': 'Utworzono kilka pokoi w krótkim czasie z tej sieci. Poczekaj chwilę i spróbuj ponownie.',
    'disp.idleExpiredTitle': 'Pokój zamknięty z powodu bezczynności',
    'disp.idleExpiredBody': 'Nieaktywne pokoje są automatycznie zwalniane, aby inni gracze mogli zagrać.',
    'disp.createFailedTitle': 'Nie udało się utworzyć pokoju',
    'disp.createFailedBody': 'Serwer nie mógł teraz utworzyć pokoju. Sprawdź połączenie i spróbuj ponownie.',
    'disp.retryRoom': 'Spróbuj ponownie',
    'disp.newRoom': 'Utwórz nowy pokój',
    'canvas.testTarget': 'CEL TESTOWY',

    'ctrl.header': 'KONTROLER',
    'ctrl.connecting': 'Łączenie…',
    'ctrl.live': 'Na żywo',
    'ctrl.reconnecting': 'Ponowne łączenie…',
    'ctrl.roomLabel': 'Pokój {code} · {color}',
    'ctrl.phaseWarmup': 'ROZGRZEWKA',
    'ctrl.phaseReady': 'GOTÓW!',
    'ctrl.phaseTour': 'T{stage} · F{wave}',
    'ctrl.phaseWave': 'FALA {wave}',
    'ctrl.phaseResults': 'WYNIKI',

    'ctrl.joinTitleClockIn': 'Wejdź na zmianę',
    'ctrl.joinTitlePair': 'Sparuj telefon z ekranem',
    'ctrl.joinDescClockIn': 'Wpisz 4-znakowy kod pokoju widoczny na dużym ekranie.',
    'ctrl.joinDescPair':
      'Wpisz swój nick i dotknij Sparuj telefon — potem zatwierdź na ekranie.',
    'ctrl.roomCodeLabel': 'Kod pokoju',
    'ctrl.roomPlaceholder': 'np. K7PM',
    'ctrl.nickLabel': 'Nick',
    'ctrl.joinBtnClockIn': 'Dołącz do zmiany',
    'ctrl.joinBtnPair': 'Sparuj telefon',
    'ctrl.joinBtnWaiting': 'Oczekiwanie na ekran…',
    'ctrl.errInvalidCode': 'Wpisz 4-znakowy kod pokoju.',
    'ctrl.errPairFallback':
      'Kod parowania wygasł — dotknij „Dołącz do zmiany” poniżej, aby wejść do pokoju {code} bezpośrednio!',

    'ctrl.modeMotion': 'Ruch telefonu',
    'ctrl.modeTrackpad': 'Panel dotykowy',
    'ctrl.motionSteps':
      '1) Włącz czujniki · 2) Wyceluj wygodnie w środek ekranu · 3) Dotknij <strong>Kalibruj i graj</strong>, aby ekran stał się wielkim spustem!',
    'ctrl.enableMotion': 'Włącz czujniki ruchu',
    'ctrl.calibratePlay': 'Kalibruj i graj',
    'ctrl.switchTrackpad': 'Przełącz na Panel dotykowy',
    'ctrl.checkingSensors': 'Sprawdzanie czujników ruchu…',
    'ctrl.trackpadPrompt': 'Przesuwaj kciukiem, aby celować',
    'ctrl.trackpadSub': 'Dotknij STRZAŁ poniżej, gdy celownik najedzie na bota',
    'ctrl.tag': 'STRZAŁ',
    'ctrl.trackpadReady': 'Panel dotykowy gotowy',
    'ctrl.markReady': 'Jestem gotowy',
    'ctrl.readyCheck': 'Gotowy ✓',
    'ctrl.tapReady': 'Dotknij: Gotowy',
    'ctrl.sensitivity': 'Czułość:',
    'ctrl.haptics': 'Wibracje: {state}',
    'ctrl.wakeAwake': 'Nie wygaszaj ekranu',
    'ctrl.wakeOn': 'Ekran aktywny: Wł',
    'ctrl.wakeUnsupported': 'Nie wygaszaj (Brak obsługi)',
    'ctrl.wakeBlocked': 'Nie wygaszaj (Zablok.)',

    'ctrl.tapAnywhere': 'DOTKNIJ GDZIEKOLWIEK',
    'ctrl.triggerDefault': 'Celuj w boty · Omijaj Sprzątacza #04!',
    'ctrl.recenter': 'Wyśrodkuj',
    'ctrl.recenteredMsg': 'Wyśrodkowano! Celuj w boty.',
    'ctrl.backSetup': 'Ustawienia / Panel',

    'ctrl.resComplete': 'Zmiana zakończona',
    'ctrl.resWait': 'Oczekiwanie na rewanż od hosta…',
    'ctrl.resPts': '{score} pkt',
    'ctrl.resPt': '{score} pkt',
    'ctrl.resTour': '{score} pkt · Turniej {tour}',

    'ctrl.fbMiss': 'Pudło — celuj dalej!',
    'ctrl.fbJammed': '⚡ BLOKADA EMP! Zaczekaj chwilę…',
    'ctrl.fbPracticeCrack': 'Pancerz pękł! Traf ponownie!',
    'ctrl.fbPracticeHit': 'Świetny strzał próbny!',
    'ctrl.fbCracked': 'PĘKNIĘTY PANCERZ! Jeszcze raz za +3!',
    'ctrl.fbCleaner': 'Ups! Zostaw Sprzątacza #04 w spokoju! (-1)',
    'ctrl.fbCat': 'MIAU! Nie strzelaj do Kota! (-2)',
    'ctrl.fbEmp': '⚡ IMPULS EMP! Spust zablokowany na 1,5s!',
    'ctrl.fbGold': 'ZŁOTA PACZKA PRIORYTETOWA! +{delta}',
    'ctrl.fbArmored': 'ROZBITY OPANCERZONY! +{delta}',
    'ctrl.fbDrone': 'Zestrzelony Dron! +{delta}',
    'ctrl.fbOrb': 'Trafiona Holo-Sfera! +{delta}',
    'ctrl.fbCryo': 'Trafiony Ślizgacz Mrozu! +{delta}',
    'ctrl.fbForge': 'Trafiony Piecownik! +{delta}',
    'ctrl.fbSprout': 'Trafiony Roślino-Bot! +{delta}',
    'ctrl.fbSkipper': 'Trafiony Skoczek! +{delta}',
    'ctrl.fbRunner': 'Odwołany Kurier! +{delta}',
    'ctrl.fbRangeBullseye': 'Trafiona tarcza! +{delta}',
    'ctrl.fbRangeDuck': 'Strącona kaczka! +{delta}',
    'ctrl.fbRangeOutlaw': 'Trafiony rewolwerowiec! +{delta}',
    'ctrl.fbRangeArmored': 'ROZBITY PANCERZ! +{delta}',
    'ctrl.fbRangeClay': 'ZESTRZELONA RZUTKA! +{delta}',
    'ctrl.fbRangeGold': 'ZŁOTY PUCHAR! +{delta}',
    'ctrl.fbRangeGhost': 'Trafiony Duch! +{delta}',
    'ctrl.fbRangePirate': 'Trafiony Pirat! +{delta}',
    'ctrl.fbRangeHolo': 'Trafiony Holo-Cel! +{delta}',
    'ctrl.fbRangeCivilian': 'Uwaga! Przyjazny Cywil! (-1)',
    'ctrl.fbRangeMascot': 'Ups! Oszczędź Maskotkę! (-2)',
    'ctrl.fbRangeBomb': '💥 BOMBA BŁYSKOWA! Blokada na 1,5s!',
    'ctrl.fbTaken': 'Już odwołany przez inną osobę!',
    'ctrl.fbCooldown': 'Ładowanie impulsu…',
    'ctrl.empMain': '⚡ BLOKADA EMP!',
    'ctrl.empTag': '⚡ BLOKADA!',

    'motion.unavailable':
      'Czujniki ruchu są niedostępne w tej przeglądarce. Użyj Panelu dotykowego.',
    'motion.https':
      'Czujniki ruchu wymagają zaufanego połączenia HTTPS (przeglądarki blokują czujniki na HTTP). Przełącz się na Panel dotykowy poniżej.',
    'motion.noData':
      'Brak danych z czujników ruchu. Sprawdź Brave Shields / Ustawienia witryny -> Czujniki ruchu -> Zezwól lub użyj Panelu dotykowego.',
    'motion.deniedIos':
      'Odmówiono dostępu do czujników ruchu. Na iOS wymagany jest zaufany certyfikat HTTPS i zgoda w Safari — użyj Panelu dotykowego.',
    'motion.deniedOther':
      'Dostęp do czujników ruchu został zablokowany. Kliknij ikonę ustawień witryny (lub Brave Shields) -> Uprawnienia -> Czujniki ruchu -> Zezwól lub użyj Panelu dotykowego.',

    'inv.heading': 'Zaproszenie: Pokój {code}',
    'inv.checking': 'Sprawdzanie statusu magazynu…',
    'inv.playMouse': 'Graj Myszą na tym PC',
    'inv.openPair': 'Otwórz Ekran i Sparuj Telefon',
    'inv.watchDisplay': 'Oglądaj na tym ekranie',
    'inv.usePhone': 'Użyj tego urządzenia jako kontrolera',
    'inv.expired': 'Ten kod pokoju wygasł lub nie istnieje.',
    'inv.rateLimited': 'Zbyt wiele zapytań z Twojej sieci. Poczekaj chwilę i odśwież stronę.',
    'inv.status':
      'Zajęte miejsca: {count} z {max}{phones}. Wybierz, jak chcesz dołączyć:',
    'inv.phonesOnlySuffix': ' · Tylko telefony',
    'inv.unreachable': 'Nie można połączyć z serwerem Bot Break.',

    'voice.btnOff': '🎙 Głos',
    'voice.btnCount': '🎙 Głos ({count})',
    'voice.btnLive': '🎙 Na żywo ({count})',
    'voice.btnMuted': '🔇 Wycisz. ({count})',
    'voice.btnListen': '🎧 Słuch ({count})',
    'voice.btnTv': '🔊 TV ({count})',
    'voice.title': 'Czat głosowy w grze',
    'voice.optHint':
      'Opcjonalne dla graczy zdalnych — lokalne telefony przy kanapie nie potrzebują głosu.',
    'voice.optHintDisplay':
      'Słyszysz czat na tym TV — lokalne telefony możesz wyciszyć poniżej (bez echa).',
    'voice.optHintController':
      'Użyj telefonu jako mikrofonu (głosy lecą z TV) albo włącz też głośnik telefonu, gdy grasz zdalnie.',
    'voice.joinBtn': 'Dołącz do głosu',
    'voice.joinTvBtn': '🔊 Głośniki TV (Odsłuch)',
    'voice.joinPcMicBtn': '🎙 + Mikrofon PC',
    'voice.joinPhoneMicBtn': '🎙 Mikrofon (Głosy na TV)',
    'voice.joinPhoneBothBtn': '🎧 Mik. + Głośnik tel.',
    'voice.connecting': 'Łączenie…',
    'voice.leaveBtn': 'Wyjdź',
    'voice.muteBtn': 'Wycisz mik.',
    'voice.unmuteBtn': 'Włącz mik.',
    'voice.retryMicBtn': 'Włącz mik.',
    'voice.speakersOn': 'Głośniki: Wł',
    'voice.speakersOff': 'Głośniki: Wył',
    'voice.phoneAudioOn': 'Głośnik tel.: Wł',
    'voice.phoneAudioOff': 'Głośnik tel.: Wył',
    'voice.statusOff': 'Wył.',
    'voice.statusLive': 'Na żywo',
    'voice.statusMuted': 'Wyciszony',
    'voice.statusListen': 'Tylko odbiór',
    'voice.statusTvSpeakers': 'Głośniki TV',
    'voice.statusPhoneMicTv': 'Mik. · Głos na TV',
    'voice.emptyPeers': 'Nikt jeszcze nie rozmawia.',
    'voice.peerYou': '(ty)',
    'voice.kindDisplay': 'Ekran',
    'voice.kindController': 'Telefon',
    'voice.hostScreenLabel': 'Ekran Hosta',
    'voice.remoteScreenLabel': 'Zdalny Ekran',
    'voice.localMuteTitle': 'Wycisz na tym TV (brak echa dla lokalnego mikrofonu)',
    'voice.localUnmuteTitle': 'Odcisz na tym TV',
    'voice.localMutedBadge': 'Wycisz. tu',
    'voice.noticeHttps':
      'Mikrofon wymaga HTTPS — połączono w trybie Tylko odbiór, więc nadal słyszysz graczy zdalnych.',
    'voice.noticeDenied':
      'Brak zgody na mikrofon — tryb Tylko odbiór. Zezwól na mikrofon lub dotknij Włącz mik.',
    'voice.noticeNoMic':
      'Nie wykryto mikrofonu — tryb Tylko odbiór, aby słyszeć innych graczy.',
    'voice.noticeListenOnly':
      'Połączono w trybie Tylko odbiór. Dotknij Włącz mik., gdy podłączysz mikrofon.',
    'voice.errUnsupported': 'Ta przeglądarka nie obsługuje czatu głosowego WebRTC.',
    'voice.triggerMute': '🎙 Wycisz',
    'voice.triggerUnmute': '🔇 Włącz mik.',
    'voice.triggerListen': '🎧 Odbiór',
  },
} as const;

export type MessageKey = keyof (typeof MESSAGES)['en'];

export function t(
  key: MessageKey,
  vars?: Record<string, string | number>,
  locale: Locale = currentLocale
): string {
  let out: string = MESSAGES[locale][key] ?? MESSAGES.en[key];
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      out = out.replaceAll(`{${k}}`, String(v));
    }
  }
  return out;
}

export interface LocalizedArenaText {
  readonly name: string;
  readonly shortName: string;
  readonly tagline: string;
  readonly mechanicName: string;
  readonly signatureLabel: string;
}

const ARENA_PL: Record<ArenaId, LocalizedArenaText> = {
  depot: {
    name: 'Nocna Zmiana · Magazyn',
    shortName: 'Depot',
    tagline: 'Klasyczne dwie taśmy z nagłym Odwróceniem Biegu',
    mechanicName: 'Odwrócenie Taśm',
    signatureLabel: 'Klasyczna Ekipa',
  },
  cryo: {
    name: 'Chłodnia Mroźnicza',
    shortName: 'Mroźnia',
    tagline: '3 mroźne poziomy z Tunelami (+15% prędkości) i Podmuchem Mrozu',
    mechanicName: '3 Poziomy i Podmuch Mrozu',
    signatureLabel: 'Ślizgacz Mrozu +2',
  },
  foundry: {
    name: 'Kuźnia Przeciążenia',
    shortName: 'Kuźnia',
    tagline: 'Skośny Mosiężny Wiadukt, Szyby Pieców i 2× Gorączka Mocy',
    mechanicName: 'Wiadukt i 2× Gorączka',
    signatureLabel: 'Piecownik +2',
  },
  neon: {
    name: 'Cyber Neon Lab',
    shortName: 'Neon Lab',
    tagline: 'Skrzyżowanie 3D w kształcie X, Brama Kwantowa i Skoki Międzytorowe',
    mechanicName: 'Skrzyżowanie X i Glitche',
    signatureLabel: 'Holo-Sfera +3',
  },
  greenhouse: {
    name: 'Szklarnia Bio-Dome',
    shortName: 'Bio-Dome',
    tagline: 'Skośny Taras Słoneczny, Tunel Bluszczu i Rój Bio-Kwitnienia',
    mechanicName: 'Rampa i Tunel Bluszczu',
    signatureLabel: 'Roślino-Bot +2',
  },
  orbital: {
    name: 'Orbitalny Pokład Cargo',
    shortName: 'Orbita',
    tagline: 'Skrzyżowane Mosty Magnetyczne, Śluzy i Fale Zero-G',
    mechanicName: 'Mosty Mag i Zero-G',
    signatureLabel: 'Flota Orbitalna +2/+3',
  },
  carnival: {
    name: 'Wesołe Miasteczko',
    shortName: 'Festyn',
    tagline: 'Dwie drewniane fale celów i gorączka nagród',
    mechanicName: 'Fale i Gorączka Nagród',
    signatureLabel: 'Kaczka +2',
  },
  saloon: {
    name: 'Dziki Zachód · Saloon',
    shortName: 'Saloon',
    tagline: 'Wychylenia zza słupków, beczki i Pojedynek w Samo Południe (2×)',
    mechanicName: 'Wychylenia i 2× Południe',
    signatureLabel: 'Rewolwerowiec +2',
  },
  tactical: {
    name: 'Poligon Taktyczny',
    shortName: 'Poligon',
    tagline: 'Ścianki wyważeniowe, worki z piaskiem i Pancerne Płyty',
    mechanicName: 'Ścianki i Płyty 2×HP',
    signatureLabel: 'Stalowa Płyta +3 (2×)',
  },
  haunted: {
    name: 'Nawiedzony Dwór',
    shortName: 'Dwór',
    tagline: 'Kamienny mur, kolumny i fala Widm o Północy',
    mechanicName: 'Wychylenia i Fala Widm',
    signatureLabel: 'Duch +2',
  },
  pirate: {
    name: 'Zatoka Piratów',
    shortName: 'Piraci',
    tagline: 'Burta galeonu, beczki rumu i Salwa Burtowa + Rzutki',
    mechanicName: 'Salwa i Podwójne Rzutki',
    signatureLabel: 'Korsarz +2',
  },
  holodeck: {
    name: 'Holo-Strzelnica',
    shortName: 'Holo-Deck',
    tagline: 'Bariery energetyczne, Holo-Cele (+3) i skoki między slotami',
    mechanicName: 'Holo-Przeciążenie i Skoki',
    signatureLabel: 'Holo-Cel +3',
  },
};

export function getArenaText(
  arenaId: ArenaId,
  locale: Locale = currentLocale
): LocalizedArenaText {
  if (locale === 'pl') return ARENA_PL[arenaId];
  const cfg = ARENA_CONFIGS[arenaId];
  return {
    name: cfg.name,
    shortName: cfg.shortName,
    tagline: cfg.tagline,
    mechanicName: cfg.mechanicName,
    signatureLabel: cfg.signatureLabel,
  };
}

const EVENT_LABELS_PL: Record<StageEventKind, string> = {
  belt_reverse: '⇄ BIEG WSTECZNY!',
  cryo_gust: '❄ PODMUCH MROZU + DRONY!',
  overclock_fever: '🔥 2× GORĄCZKA PRZECIĄŻENIA!',
  neon_glitch: '⚡ GLITCH KWANTOWY!',
  pollen_bloom: '🌿 RÓJ BIO-KWITNIENIA!',
  zero_g_drift: '🚀 DRYF ZERO-G!',
  time_freeze: '❄ ZAMROŻENIE CZASU!',
  carnival_frenzy: '🎪 GORĄCZKA NAGRÓD!',
  high_noon: '🤠 2× SAMO POŁUDNIE!',
  breach_drill: '🎯 ALARM WYWAŻENIA!',
  midnight_haunt: '👻 PÓŁNOC WIDM!',
  broadside_volley: '🏴‍☠️ SALWA BURTOWA!',
  holo_overdrive: '🔮 HOLO-PRZECIĄŻENIE!',
};

export function translateStageEventLabel(
  event: StageEvent,
  locale: Locale = currentLocale
): string {
  if (locale === 'pl') return EVENT_LABELS_PL[event.kind] ?? event.label;
  return event.label;
}

export function translateBoosterLabel(
  raw: string,
  locale: Locale = currentLocale
): string {
  if (locale !== 'pl') return raw;
  if (raw.includes('2× POINTS')) return '★ 2× PUNKTY (8s)!';
  const magMatch = raw.match(/MAGNET SWEEP \+(\d+)/);
  if (magMatch) return `🧲 MAGNES +${magMatch[1]}!`;
  if (raw.includes('TIME FREEZE')) return '❄ ZAMROŻENIE CZASU (5s)!';
  const jackMatch = raw.match(/JACKPOT \+(\d+)/);
  if (jackMatch) return `🎁 JACKPOT +${jackMatch[1]}!`;
  if (raw.includes('RAPID FIRE')) return '⚡ SZYBKI OGIEŃ (7s)!';
  if (raw.includes('PARCEL STAMPEDE')) return '📦 NAWAŁA PACZEK!';
  if (raw.includes('CAT PARADE')) return '🐱 PARADA KOTÓW!';
  return raw;
}

export function translatePaText(
  raw: string,
  locale: Locale = currentLocale
): string {
  if (locale !== 'pl') return raw;

  if (raw.includes('CONVEYOR REVERSAL')) {
    return '⇄ ODWRÓCENIE BIEGU! Taśmy jadą w drugą stronę!';
  }
  if (raw.includes('CRYO GUST')) {
    return '❄ PODMUCH MROZU! Taśmy oblodzone + nalot Dronów!';
  }
  if (raw.includes('OVERCLOCK FEVER')) {
    return '🔥 GORĄCZKA PRZECIĄŻENIA! Wszystkie punkty ×2!';
  }
  if (raw.includes('QUANTUM GLITCH')) {
    return '⚡ GLITCH KWANTOWY! Boty zmieniły tory + Holo-Sfera (+3)!';
  }
  if (raw.includes('BIO-BLOOM SWARM')) {
    return '🌿 RÓJ BIO-KWITNIENIA! Bonusowe Roślino-Boty + Dron!';
  }
  if (raw.includes('ZERO-G DRIFT')) {
    return '🚀 DRYF ZERO-G! Nieważkość + Orbitalna Holo-Sfera!';
  }
  if (raw.includes('PRIZE FRENZY')) {
    return '🎪 GORĄCZKA NAGRÓD! Seria Kaczek i Złoty Puchar!';
  }
  if (raw.includes('HIGH NOON')) {
    return '🤠 SAMO POŁUDNIE! Pojedynek Rewolwerowców i 2× punkty!';
  }
  if (raw.includes('BREACH DRILL')) {
    return '🎯 ALARM WYWAŻENIA! Salwa Pancernych Płyt i Tarcz!';
  }
  if (raw.includes('MIDNIGHT HAUNT')) {
    return '👻 PÓŁNOC WIDM! Wyskakują Duchy — uwaga na Maskotki!';
  }
  if (raw.includes('BROADSIDE VOLLEY')) {
    return '🏴‍☠️ SALWA BURTOWA! Korsarze + Podwójne Rzutki!';
  }
  if (raw.includes('HOLO-OVERDRIVE')) {
    return '🔮 HOLO-PRZECIĄŻENIE! Zamiana slotów i Holo-Cele (+3)!';
  }
  if (raw.startsWith('GOLDEN TROPHY TARGET')) {
    return 'ZŁOTY PUCHAR (+3) NA STRZELNICY!';
  }
  if (raw.includes('Friendly Civilian Cutout')) {
    return 'Przyjazny Cywil! Wstrzymaj ogień! (-1 pkt)';
  }
  if (raw.includes('Range Mascot')) {
    return 'Hej! Oszczędź Maskotkę strzelnicy! (-2 pkt)';
  }
  if (raw.includes('FLASH BOMB')) {
    return '💥 BOMBA BŁYSKOWA! Spust zablokowany na 1,5s!';
  }
  if (raw.startsWith('SHIFT COMPLETE')) {
    return 'ZMIANA ZAKOŃCZONA · Zapisywanie wyników!';
  }
  if (raw.startsWith('WAVE 2')) {
    return 'FALA 2 · Bonusy, Opancerzone, Koty i Baterie EMP!';
  }
  if (raw.startsWith('FINAL WAVE')) {
    return 'OSTATNIA FALA · Złote Paczki (+3) i Niespodzianki!';
  }
  if (raw.startsWith('PRIORITY GOLD RETURN')) {
    return 'ZŁOTA PACZKA PRIORYTETOWA (+3) NA TAŚMIE!';
  }
  if (raw.startsWith('REMATCH')) {
    return 'REWANŻ · Nowa fala na taśmach!';
  }
  if (raw.includes('Cleaner #04')) {
    return 'Zostaw Sprzątacza #04 w spokoju! (-1 pkt)';
  }
  if (raw.includes('Depot Cat')) {
    return 'MIAU! Nie strzelaj do Kota! (-2 pkt)';
  }
  if (raw.includes('EMP SURGE')) {
    return '⚡ IMPULS EMP! Spust zablokowany na 1,5s!';
  }
  if (
    raw.includes('2× POINTS') ||
    raw.includes('MAGNET SWEEP') ||
    raw.includes('TIME FREEZE') ||
    raw.includes('JACKPOT') ||
    raw.includes('RAPID FIRE') ||
    raw.includes('PARCEL STAMPEDE') ||
    raw.includes('CAT PARADE')
  ) {
    return translateBoosterLabel(raw, 'pl');
  }

  for (const id of Object.keys(ARENA_CONFIGS) as ArenaId[]) {
    const enUpper = ARENA_CONFIGS[id].name.toUpperCase();
    if (raw.includes(enUpper)) {
      const pl = ARENA_PL[id];
      if (raw.startsWith('SOLO PRACTICE')) {
        return `TRENING SOLO · ${pl.name.toUpperCase()}`;
      }
      const tourStartMatch = raw.match(/^SHIFT (\d+)\/(\d+) · .* · Starts in/);
      if (tourStartMatch) {
        return `ETAP ${tourStartMatch[1]}/${tourStartMatch[2]} · ${pl.name.toUpperCase()} · Start za 3…`;
      }
      const tourMatch = raw.match(/^SHIFT (\d+)\/(\d+)/);
      if (tourMatch) {
        return `ETAP ${tourMatch[1]}/${tourMatch[2]} · ${pl.name.toUpperCase()}!`;
      }
      if (raw.startsWith('GET READY')) {
        return `PRZYGOTUJ SIĘ · ${pl.name.toUpperCase()} za 3…`;
      }
      return `${pl.name.toUpperCase()} · ${pl.mechanicName}!`;
    }
  }

  return raw;
}

const AWARDS_PL: Record<string, string> = {
  'Priority Express': 'Złoty Ekspres',
  'Armor Breaker': 'Łamacz Pancerzy',
  'Cat & Cleaner Pal': 'Przyjaciel Kotów i Sprzątacza',
  'Short-Circuited!': 'Zwarcie Obwodów!',
  'Oops, Sorry Team!': 'Ups, Przepraszam!',
  'Sharpest Scanner': 'Sokoli Skaner',
  'Trigger Happy': 'Szybki Spust',
};

export function translateAwardTitle(
  title: string,
  locale: Locale = currentLocale
): string {
  if (locale === 'pl') return AWARDS_PL[title] ?? title;
  return title;
}

const IDENTITY_COLORS_PL: Record<string, string> = {
  Cyan: 'Cyjan',
  'Hot Pink': 'Różowy',
  Lime: 'Limonka',
  Amber: 'Bursztyn',
  Violet: 'Fiolet',
  Coral: 'Koral',
};

export function translateIdentityName(
  name: string,
  locale: Locale = currentLocale
): string {
  if (locale === 'pl') return IDENTITY_COLORS_PL[name] ?? name;
  return name;
}

const PL_ERRORS: Record<string, string> = {
  ROOM_NOT_FOUND: 'Nie znaleziono pokoju lub pokój wygasł.',
  ROOM_FULL: 'Pokój jest pełny (maks. 6 graczy).',
  PHONES_ONLY: 'Host włączył tryb „Tylko telefony” w tym pokoju.',
  PAIR_INVALID: 'Kod parowania jest nieprawidłowy lub wygasł.',
  PAIR_EXPIRED: 'Kod parowania wygasł. Wygeneruj nowy na ekranie.',
  PAIR_USED: 'Ten kod parowania został już użyty.',
  PAIR_FORBIDDEN: 'Tylko ekran źródłowy może potwierdzić parowanie.',
  PAIR_DECLINED: 'Ekran odrzucił prośbę o parowanie.',
  NEED_PLAYERS:
    'Potrzeba min. 2 gotowych graczy do startu (albo użyj Treningu Solo).',
  HOST_ONLY: 'Tylko host może uruchomić grę.',
  DISPLAY_GONE: 'Ekran źródłowy rozłączył się.',
  VOICE_FULL: 'Kanał głosowy jest pełny (maks. 8 osób).',
  NO_ROOM: 'Najpierw połącz się z ekranem lub miejscem gracza.',
  SERVER_FULL: 'Serwer osiągnął limit aktywnych pokoi. Spróbuj ponownie za chwilę.',
  RATE_LIMITED: 'Zbyt wiele zapytań. Poczekaj chwilę i spróbuj ponownie.',
  ROOM_IDLE_EXPIRED: 'Pokój został zamknięty z powodu braku aktywności. Utwórz nowy pokój, aby grać dalej.',
};

export function translateServerError(
  code: string,
  fallbackMessage: string,
  locale: Locale = currentLocale
): string {
  if (locale === 'pl' && PL_ERRORS[code]) {
    return PL_ERRORS[code];
  }
  return fallbackMessage;
}

const SHIFT_NICKNAMES_PL = [
  'Mistrz Taśmy',
  'Skaner Pro',
  'Zwinny Kurier',
  'As Magazynu',
  'Łowca Paczek',
  'Operator Wózka',
  'Błyskawica',
  'Magnesik',
  'Królowa Zmiany',
  'Kumpel Kota',
];

export function getShiftNicknames(
  enDefault: readonly string[],
  locale: Locale = currentLocale
): readonly string[] {
  return locale === 'pl' ? SHIFT_NICKNAMES_PL : enDefault;
}
