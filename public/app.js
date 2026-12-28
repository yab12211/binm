
(() => {
  'use strict';

  const LETTERS = ['B', 'I', 'N', 'G', 'O'];
  const BALL_CLASSES = ['ball-b', 'ball-i', 'ball-n', 'ball-g', 'ball-o'];
  const RING_CIRCUMFERENCE = 283;

  let ws = null;
  let reconnectTimer = null;
  let gameState = null;
  let cachedCards = [];
  let cachedNextRoundCards = [];
  let serverTimeOffset = 0;
  let localDaubs = new Set(['2,2']);
  let autoDaub = false;
  let soundEnabled = true;
  let voiceEnabled = true;
  let audioCtx = null;
  let lastAnnouncedMinMissing = null;
  let lastBallCount = 0;
  let previewingCardId = null;
  let dismissedWinnerRound = null;
  let claimPending = false;
  let nextRoundSelectionMode = false;
  let playerViewMode = 'cards';
  let shownPopupAds = new Set();
  let dismissedBannerAdId = null;
  let averageHistoricalDrawCount = null;
  let speechPrimed = false;
  let pendingSpeechQueue = [];
  let ballAudio = null;
  let ballAudioPreloaded = false;
  const ballAudioClips = new Map();
  let cardsGridSignature = '';
  let cardGridElements = new Map();

  const $ = (id) => document.getElementById(id);

  const els = {
    confettiCanvas: $('confettiCanvas'),
    roundNumber: $('roundNumber'),
    phaseBadge: $('phaseBadge'),
    timerPill: $('timerPill'),
    timerLabel: $('timerLabel'),
    timerValue: $('timerValue'),
    balanceDisplay: $('balanceDisplay'),
    bonusDisplay: $('bonusDisplay'),
    soundToggleBtn: $('soundToggleBtn'),
    voiceToggleBtn: $('voiceToggleBtn'),
    themeToggleBtn: $('themeToggleBtn'),
    themeSunIcon: $('themeSunIcon'),
    themeMoonIcon: $('themeMoonIcon'),
    languageToggleBtn: $('languageToggleBtn'),
    languageToggleLabel: $('languageToggleLabel'),
    toastContainer: $('toastContainer'),
    bingoValidationOverlay: $('bingoValidationOverlay'),
    appBrandName: $('appBrandName'),

    authModal: $('authModal'),
    tgGateTitle: $('tgGateTitle'),
    tgGateMessage: $('tgGateMessage'),

    cardPreviewModal: $('cardPreviewModal'),
    previewCardTitle: $('previewCardTitle'),
    previewCardStatus: $('previewCardStatus'),
    previewCardSubtext: $('previewCardSubtext'),
    previewBingoGrid: $('previewBingoGrid'),
    previewCancelBtn: $('previewCancelBtn'),
    previewSelectBtn: $('previewSelectBtn'),

    headerWinnerPrize: $('headerWinnerPrize'),
    winnerPrizeMetric: $('winnerPrizeMetric'),

    selectionView: $('selectionView'),
    selectionHero: $('selectionHero'),
    selectionInfo: $('selectionInfo'),
    selectionHeading: $('selectionHeading'),
    selectionSubtext: $('selectionSubtext'),
    selectionProgressBar: $('selectionProgressBar'),
    randomCardBtn: $('randomCardBtn'),
    cardsClaimedCount: $('cardsClaimedCount'),
    cardsGrid: $('cardsGrid'),

    playView: $('playView'),
    gameUnavailableNotice: $('gameUnavailableNotice'),
    gamePhaseNoticeTitle: $('gamePhaseNoticeTitle'),
    gamePhaseNoticeText: $('gamePhaseNoticeText'),
    gameUnavailableCardsBtn: $('gameUnavailableCardsBtn'),
    playGrid: $('playGrid'),
    winnerBanner: $('winnerBanner'),
    winnerCloseBtn: $('winnerCloseBtn'),
    winnerTag: $('winnerTag'),
    winnerTitle: $('winnerTitle'),
    winnerDetails: $('winnerDetails'),
    nextRoundNote: $('nextRoundNote'),
    winnerCardPreview: $('winnerCardPreview'),

    ringProgress: $('ringProgress'),
    currentBall: $('currentBall'),
    drawCountText: $('drawCountText'),
    nextBallCountdown: $('nextBallCountdown'),
    roundProgressTrack: $('roundProgressTrack'),
    roundProgressBar: $('roundProgressBar'),
    nextDrawProgressTrack: $('nextDrawProgressTrack'),
    nextDrawProgressBar: $('nextDrawProgressBar'),
    amharicCallText: $('amharicCallText'),
    recentBalls: $('recentBalls'),

    myCardContainer: $('myCardContainer'),
    myCardTitle: $('myCardTitle'),
    proximityBadge: $('proximityBadge'),
    autoDaubCheckbox: $('autoDaubCheckbox'),
    myBingoGrid: $('myBingoGrid'),
    claimBingoBtn: $('claimBingoBtn'),
    spectatorNotice: $('spectatorNotice'),
    spectatorNoticeText: $('spectatorNoticeText'),
    spectatorWaitProgress: $('spectatorWaitProgress'),
    spectatorWaitProgressTrack: $('spectatorWaitProgressTrack'),
    spectatorWaitProgressBar: $('spectatorWaitProgressBar'),
    masterBoard: $('masterBoard'),

    activityFeed: $('activityFeed')
  };

  // Safe DOM helpers
  function setText(element, value) {
    if (element && element.textContent !== String(value)) {
      element.textContent = value;
    }
  }

  function setWidth(element, value) {
    if (element && element.style.width !== String(value)) {
      element.style.width = value;
    }
  }

  function toggleClass(element, className, enabled) {
    if (element) element.classList.toggle(className, enabled);
  }

  function currentLanguage() {
    return window.AmharicBingo?.getUiLanguage() || 'am';
  }

  function updateLanguageControl(language = currentLanguage()) {
    const targetLanguage = language === 'am' ? 'English' : 'Amharic';
    setText(els.languageToggleLabel, language === 'am' ? 'EN' : 'አማ');
    if (els.languageToggleBtn) {
      els.languageToggleBtn.title = `Switch language to ${targetLanguage}`;
      els.languageToggleBtn.setAttribute('aria-label', `Switch language to ${targetLanguage}`);
    }
  }

  function applyTheme(theme) {
    const selectedTheme = theme === 'light' ? 'light' : 'dark';
    document.documentElement.dataset.theme = selectedTheme;
    const chromeColor = selectedTheme === 'dark' ? '#081810' : '#f2f0e9';
    try {
      window.Telegram?.WebApp?.setHeaderColor?.(chromeColor);
      window.Telegram?.WebApp?.setBackgroundColor?.(chromeColor);
    } catch {}
    try {
      window.localStorage.setItem('bingo-theme', selectedTheme);
    } catch {}

    const isDark = selectedTheme === 'dark';
    toggleClass(els.themeSunIcon, 'hidden', !isDark);
    toggleClass(els.themeMoonIcon, 'hidden', isDark);
    if (els.themeToggleBtn) {
      const targetTheme = isDark ? 'light' : 'dark';
      els.themeToggleBtn.title = `Switch to ${targetTheme} mode`;
      els.themeToggleBtn.setAttribute('aria-label', `Switch to ${targetTheme} mode`);
      els.themeToggleBtn.setAttribute('aria-pressed', String(!isDark));
    }
  }

  applyTheme(document.documentElement.dataset.theme || 'dark');
  window.addEventListener('storage', event => {
    if (event.key === 'bingo-theme') applyTheme(event.newValue);
  });
  updateLanguageControl();

  function speakAmharic(amharicText, phoneticText) {
    if (
      !voiceEnabled ||
      typeof window === 'undefined' ||
      !('speechSynthesis' in window)
    ) return;

    try {
      const synth = window.speechSynthesis;

      const voices = synth.getVoices ? synth.getVoices() : [];
      const amVoice = voices.find(
        (v) => v.lang && v.lang.toLowerCase().startsWith('am')
      );

      const utterance = new SpeechSynthesisUtterance(
        amVoice ? amharicText : phoneticText
      );

      if (amVoice) {
        utterance.voice = amVoice;
        utterance.lang = amVoice.lang;
      } else {
        utterance.lang = 'en-US';
      }

      utterance.rate = 0.95;
      utterance.pitch = 1.05;
      if (!speechPrimed) {
        pendingSpeechQueue.push({ synth, utterance });
        return;
      }
      if (synth.paused) synth.resume();
      synth.cancel();
      window.setTimeout(() => synth.speak(utterance), 50);
    } catch (error) {
      console.warn('Speech synthesis unavailable:', error);
    }
  }

  function primeSpeech() {
    if (!ballAudioPreloaded && typeof Audio === 'function') {
      ballAudioPreloaded = true;
      for (let number = 1; number <= 75; number += 1) {
        const audio = new Audio(`/audio/${number}.mp3`);
        audio.preload = 'auto';
        ballAudioClips.set(number, audio);
        audio.load();
      }
    }
    if (speechPrimed || !('speechSynthesis' in window)) return;
    try {
      const synth = window.speechSynthesis;
      const prime = new SpeechSynthesisUtterance('');
      prime.volume = 0;
      synth.cancel();
      synth.speak(prime);
      speechPrimed = true;
      const queued = pendingSpeechQueue.splice(0);
      for (const item of queued) {
        if (item.synth.paused) item.synth.resume();
        window.setTimeout(() => item.synth.speak(item.utterance), 50);
      }
    } catch {}
  }

  function stopBallAudio() {
    if (!ballAudio) return;
    try {
      ballAudio.pause();
      ballAudio.currentTime = 0;
    } catch {}
  }

  function speakAmharicBall(num) {
    if (!voiceEnabled || typeof window === 'undefined') return;

    const ballNumber = Number(num);
    if (!Number.isInteger(ballNumber) || ballNumber < 1 || ballNumber > 75) return;

    const fallbackToSpeech = () => {
      if (!window.AmharicBingo) return;
      try {
        const call = window.AmharicBingo.formatAmharicCall(ballNumber);
        speakAmharic(call.amharicText, call.phoneticText);
      } catch (error) {
        console.warn('Amharic call failed:', error);
      }
    };

    if (typeof Audio !== 'function') {
      fallbackToSpeech();
      return;
    }

    try {
      stopBallAudio();
      ballAudio = ballAudioClips.get(ballNumber) || new Audio(`/audio/${ballNumber}.mp3`);
      const playPromise = ballAudio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((error) => {
          if (error?.name !== 'AbortError' && error?.name !== 'NotAllowedError') {
            console.warn(`Amharic audio playback failed for #${ballNumber}:`, error);
            fallbackToSpeech();
          }
        });
      }
    } catch (error) {
      console.warn(`Amharic audio playback failed for #${ballNumber}:`, error);
      fallbackToSpeech();
    }
  }

  function playSfx(kind) {
    if (!soundEnabled) return;

    try {
      const AudioContextClass =
        window.AudioContext || window.webkitAudioContext;

      if (!AudioContextClass) return;

      if (!audioCtx) audioCtx = new AudioContextClass();

      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }

      const now = audioCtx.currentTime;

      const playNote = (
        freq,
        start,
        dur,
        type = 'sine',
        gainVal = 0.08
      ) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();

        osc.type = type;
        osc.frequency.setValueAtTime(freq, start);
        gain.gain.setValueAtTime(gainVal, start);
        gain.gain.exponentialRampToValueAtTime(0.001, start + dur);

        osc.connect(gain);
        gain.connect(audioCtx.destination);

        osc.start(start);
        osc.stop(start + dur);
      };

      if (kind === 'ball') {
        playNote(660, now, 0.1, 'triangle', 0.07);
        playNote(880, now + 0.06, 0.12, 'triangle', 0.06);
      } else if (kind === 'daub') {
        playNote(520, now, 0.08, 'sine', 0.08);
      } else if (kind === 'oneAway') {
        playNote(587, now, 0.1, 'triangle', 0.09);
        playNote(784, now + 0.09, 0.12, 'triangle', 0.09);
        playNote(1046, now + 0.18, 0.2, 'triangle', 0.09);
      } else if (kind === 'bingo') {
        [523, 659, 784, 1046].forEach((f, idx) => {
          playNote(f, now + idx * 0.09, 0.26, 'triangle', 0.11);
        });
      } else if (kind === 'error') {
        playNote(220, now, 0.18, 'sawtooth', 0.06);
      }
    } catch (error) {
      console.warn('Audio unavailable:', error);
    }
  }

  function launchConfetti() {
    const canvas = els.confettiCanvas;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const colors = [
      '#fcf6ba',
      '#bf953f',
      '#00f0ff',
      '#10b981',
      '#ec4899',
      '#f59e0b'
    ];

    const particles = Array.from({ length: 120 }, () => ({
      x: Math.random() * canvas.width,
      y: -20 - Math.random() * 140,
      w: 6 + Math.random() * 6,
      h: 8 + Math.random() * 8,
      vx: -3 + Math.random() * 6,
      vy: 3 + Math.random() * 5,
      rot: Math.random() * 360,
      vRot: -6 + Math.random() * 12,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));

    let frame = 0;

    function step() {
      frame++;
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      let alive = false;

      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.08;
        p.rot += p.vRot;

        if (p.y < canvas.height + 40) alive = true;

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate((p.rot * Math.PI) / 180);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }

      if (alive && frame < 180) {
        requestAnimationFrame(step);
      } else {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    }

    requestAnimationFrame(step);
  }

  function getCardMinMissing(card, drawnNumbers) {
    if (!card || !Array.isArray(card.grid)) return 5;

    const drawnSet = new Set(drawnNumbers || []);

    const matched = (r, c) =>
      card.grid[r][c] === 'FREE' || drawnSet.has(card.grid[r][c]);

    let minMissing = 5;

    for (let r = 0; r < 5; r++) {
      let missing = 0;

      for (let c = 0; c < 5; c++) {
        if (!matched(r, c)) missing++;
      }

      minMissing = Math.min(minMissing, missing);
    }

    for (let c = 0; c < 5; c++) {
      let missing = 0;

      for (let r = 0; r < 5; r++) {
        if (!matched(r, c)) missing++;
      }

      minMissing = Math.min(minMissing, missing);
    }

    let d1 = 0;
    let d2 = 0;

    for (let i = 0; i < 5; i++) {
      if (!matched(i, i)) d1++;
      if (!matched(i, 4 - i)) d2++;
    }

    return Math.min(minMissing, d1, d2);
  }

  function getBallColIndex(num) {
    return Math.floor((num - 1) / 15);
  }

  function showToast(message, type = 'info') {
    if (!els.toastContainer) {
        console.log(`[${type}] ${message}`);
        return;
    }

    // Remove existing toast before adding a new one
    const existingToast = document.getElementById('toast');
    if (existingToast) {
        existingToast.remove();
    }

    const toast = document.createElement('div');
    toast.id = 'toast';
    toast.className = `toast ${type}`;
    toast.textContent = message;
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
    toast.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');

    els.toastContainer.appendChild(toast);

    window.setTimeout(() => {
      if (!toast.isConnected) return;
      toast.classList.add('toast-leaving');
      window.setTimeout(() => toast.remove(), 180);
    }, 2000);
  }

  function showActionResponse(message, type = 'info', title = 'Action response') {
    const modal = $('actionResponseModal');
    if (!modal) {
      showToast(message, type);
      return;
    }
    setText($('actionResponseTitle'), title);
    setText($('actionResponseMessage'), message);
    const icon = $('actionResponseIcon');
    if (icon) {
      icon.textContent =
        type === 'error' ? 'error' :
        type === 'success' ? 'check_circle' :
        'info';
      icon.dataset.type = type;
    }
    modal.classList.remove('hidden');
  }

  function formatMmSs(ms) {
    const clamped = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(clamped / 60);
    const s = clamped % 60;

    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function estimateCurrentRoundRemainingSeconds() {
    if (!gameState) return 0;
    const cfg = gameState.config || {};
    const drawn = Array.isArray(gameState.drawnNumbers) ? gameState.drawnNumbers.length : 0;
    const averageDrawnCount = averageHistoricalDrawCount ?? 75;
    const remainingDraws = Math.max(1, averageDrawnCount - drawn);
    const drawIntervalMs = Number(cfg.drawIntervalMs || 3000);
    const resetSeconds = Number(cfg.resetDelayMs || 10000) / 1000;
    const hasNextDraw = Boolean(gameState.timers?.nextDrawAt);
    const serverRemaining = hasNextDraw
      ? Math.max(0, gameState.timers.nextDrawAt - (Date.now() + serverTimeOffset))
      : 0;
    const remainingDrawMs = hasNextDraw
      ? serverRemaining + (Math.max(0, remainingDraws - 1) * drawIntervalMs)
      : remainingDraws * drawIntervalMs;
    const estimatedMs = remainingDrawMs + (resetSeconds * 1000);
    return Math.max(0, Math.ceil(estimatedMs / 1000));
  }

  async function loadAverageHistoricalDrawCount() {
    try {
      const response = await fetch('/api/round-duration-estimate', {
        cache: 'no-store'
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        throw new Error(data.reason || 'Could not load historical round duration.');
      }
      const average = data.averageDrawnCount;
      averageHistoricalDrawCount =
        average !== null && Number.isFinite(Number(average))
          ? Number(average)
          : null;
    } catch (error) {
      console.error('Could not load historical round duration:', error);
    }
  }

  function formatEstimatedWait(totalSeconds) {
    const seconds = Math.max(0, Math.round(totalSeconds));
    if (seconds < 60) return `${seconds}s`;
    const minutes = Math.floor(seconds / 60);
    const remaining = seconds % 60;
    return remaining ? `about ${minutes}m ${remaining}s` : `about ${minutes}m`;
  }

  function showTelegramGate(title, message) {
    setText(els.tgGateTitle, title);
    setText(els.tgGateMessage, message);
    toggleClass(els.authModal, 'hidden', false);
  }

  function escapeHtml(value) {
    const element = document.createElement('div');
    element.textContent = String(value);
    return element.innerHTML;
  }

  async function loadPlayerAds() {
    try {
      const response = await fetch('/api/ads');
      const data = await response.json();
      if (!response.ok || !data.ok) return;

      const banner = data.ads.find((ad) => ad.placement === 'banner');
      const bannerElement = $('playerBannerAd');
      if (banner && bannerElement && dismissedBannerAdId !== banner.id) {
        bannerElement.dataset.adId = banner.id;
        bannerElement.querySelectorAll(':scope > :not(#closePlayerBannerAd)').forEach((node) => node.remove());
        const bannerLink = document.createElement('a');
        const bannerHasAction = configureAdActionLink(bannerLink, banner.actionUrl);
        const bannerContent = bannerHasAction ? bannerLink : document.createElement('div');
        bannerContent.classList.add('player-banner-content');
        if (banner.imageUrl) {
          const image = document.createElement('img');
          image.src = normalizeAdImageUrl(banner.imageUrl);
          image.alt = '';
          image.referrerPolicy = 'no-referrer';
          image.loading = 'eager';
          image.decoding = 'async';
          image.addEventListener('error', () => image.classList.add('hidden'), { once: true });
          bannerContent.append(image);
        }
        const text = document.createElement('div');
        text.innerHTML = `<strong>${escapeHtml(banner.title)}</strong><span>${escapeHtml(banner.message)}</span>`;
        bannerContent.append(text);
        bannerElement.append(bannerContent);
        bannerElement.classList.remove('hidden');
      } else if (bannerElement) {
        bannerElement.classList.add('hidden');
      }

      const popup = data.ads.find((ad) => ad.placement === 'popup');
      if (popup && !shownPopupAds.has(popup.id)) {
        shownPopupAds.add(popup.id);
        $('playerPopupAdTitle').textContent = popup.title;
        $('playerPopupAdMessage').textContent = popup.message;
        const image = $('playerPopupAdImage');
        if (popup.imageUrl) {
          image.src = normalizeAdImageUrl(popup.imageUrl);
          image.referrerPolicy = 'no-referrer';
          image.loading = 'eager';
          image.classList.remove('hidden');
          image.addEventListener('error', () => image.classList.add('hidden'), { once: true });
        } else {
          image.removeAttribute('src');
          image.classList.add('hidden');
        }
        const action = $('playerPopupAdAction');
        if (configureAdActionLink(action, popup.actionUrl)) {
          action.classList.remove('hidden');
        } else {
          action.removeAttribute('href');
          action.classList.add('hidden');
        }
        $('playerPopupAd').classList.remove('hidden');
      }
    } catch (error) {
      console.warn('Could not load advertisements:', error);
    }
  }

  function configureAdActionLink(anchor, rawUrl) {
    const value = String(rawUrl || '').trim();
    if (!value) return false;

    let destination;
    try {
      destination = new URL(value, location.origin);
    } catch (error) {
      console.warn('Ignoring advertisement with an invalid action URL:', error);
      return false;
    }

    if (!['http:', 'https:', 'tg:'].includes(destination.protocol)) {
      console.warn('Ignoring advertisement with an unsupported action URL protocol.');
      return false;
    }

    const telegramHosts = ['t.me', 'www.t.me', 'telegram.me', 'www.telegram.me'];
    const isTelegramDestination = telegramHosts.includes(destination.hostname.toLowerCase());
    if (isTelegramDestination) {
      destination.hostname = 't.me';
      if (destination.protocol === 'http:') destination.protocol = 'https:';
    }

    anchor.href = destination.href;
    if (destination.protocol === 'tg:') {
      anchor.removeAttribute('target');
      anchor.removeAttribute('rel');
      return true;
    }

    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.addEventListener('click', (event) => {
      const telegramWebApp = window.Telegram?.WebApp;
      const openLink = isTelegramDestination
        ? telegramWebApp?.openTelegramLink
        : telegramWebApp?.openLink;
      if (typeof openLink === 'function') {
        openLink.call(telegramWebApp, destination.href);
        event.preventDefault();
      }
    });
    return true;
  }

  function normalizeAdImageUrl(rawUrl) {
    const value = String(rawUrl || '').trim();
    if (!value) return '';
    if (/^(?:data|blob):/i.test(value)) return value;
    if (value.startsWith('//')) return `${location.protocol}${value}`;
    if (/^https?:\/\//i.test(value)) {
      if (location.protocol === 'https:' && /^http:\/\//i.test(value)) {
        return value.replace(/^http:/i, 'https:');
      }
      return value;
    }
    if (value.startsWith('/')) return new URL(value, location.origin).href;
    return new URL(value, `${location.origin}/`).href;
  }

  function connectWebSocket() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';

    try {
      ws = new WebSocket(`${proto}//${location.host}`);
    } catch (error) {
      console.error('WebSocket creation failed:', error);
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connectWebSocket, 3000);
      return;
    }

    ws.addEventListener('open', async () => {
      let token = sessionStorage.getItem('bingo_auth_token');
      const initData = window.Telegram?.WebApp?.initData || '';

      if (initData) {
        try {
          window.Telegram.WebApp.ready();
          window.Telegram.WebApp.expand();

          if (!token) {
            const res = await fetch('/api/auth/telegram-webapp', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json'
              },
              body: JSON.stringify({ initData })
            });

            const data = await res.json();

            if (res.ok && data.ok && data.token) {
              token = data.token;
              sessionStorage.setItem('bingo_auth_token', token);
            } else {
              showTelegramGate(
                'Registration Required',
                data.reason || 'Please register in our Telegram bot first, then tap Play.'
              );
              return;
            }
          }
        } catch (error) {
          console.error('Telegram authentication failed:', error);

          showTelegramGate(
            'Connection Error',
            'Could not verify Telegram session. Please reopen from Telegram.'
          );
          return;
        }
      } else if (!token) {
        showTelegramGate(
          'Telegram Mini App Only',
          'Open our Telegram Bot, tap Register to share your phone number, and launch the game using the Play button.'
        );
        return;
      }

      if (token) {
        send({ type: 'JOIN', token });
      }
    });

    ws.addEventListener('message', (event) => {
      let msg;

      try {
        msg = JSON.parse(event.data);
      } catch (error) {
        console.error('Invalid WebSocket message:', error);
        return;
      }

      if (msg.type === 'STATE') {
        handleStateUpdate(msg);
      } else if (msg.type === 'ACTION_RESULT') {
        handleActionResult(msg);
      } else if (msg.type === 'DAUB_SYNC') {
        localDaubs = new Set(msg.daubed || []);
        renderMyCard();
      } else if (msg.type === 'AUTH_REQUIRED') {
        sessionStorage.removeItem('bingo_auth_token');

        showTelegramGate(
          'Session Expired',
          'Please close and reopen the game from the Telegram Bot Play button.'
        );
      } else if (msg.type === 'ERROR') {
        showToast(msg.message || 'An unexpected error occurred.', 'error');
      }
    });

    ws.addEventListener('close', () => {
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connectWebSocket, 1500);
    });

    ws.addEventListener('error', (error) => {
      console.error('WebSocket error:', error);
    });
  }

  function send(payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    } else {
      showToast('Not connected to the game server. Please wait.', 'error');
      return false;
    }
  }

  function updateClaimButton() {
    const button = els.claimBingoBtn;
    if (!button) return;

    button.disabled = claimPending || gameState?.phase !== 'PLAYING';
    button.setAttribute('aria-busy', claimPending ? 'true' : 'false');
    button.textContent = claimPending
      ? '⏳ Checking your BINGO...'
      : '⚡ BINGO! CLAIM WIN';
    toggleClass(els.bingoValidationOverlay, 'hidden', !claimPending);
  }

  function resetClaimPending() {
    claimPending = false;
    updateClaimButton();
  }

  function handleActionResult(msg) {
    if (msg.action === 'SELECT_CARD' || msg.action === 'RELEASE_CARD') {
      if (!msg.ok) {
        playSfx('error');
        showToast(msg.reason || 'Card action failed.', 'error');
      } else if (msg.action === 'SELECT_CARD') {
        closeCardPreview();
        showToast('Card selected successfully.', 'success');
        return;
      } else {
        showToast('Card released successfully.', 'success');
        closeCardPreview();
        showPlayerView('cards');
        return;
      }
      if (previewingCardId !== null) {
        renderCardPreviewModal();
      }
      return;
    }

    if (msg.action === 'CLAIM_BINGO') {
      resetClaimPending();
      if (!msg.ok) {
        playSfx('error');
        showToast(msg.reason || 'BINGO claim rejected.', 'error');
        if (Array.isArray(msg.daubed)) {
          localDaubs = new Set(msg.daubed);
          renderMyCard();
        }
      } else {
        playSfx('bingo');

        showActionResponse(
          `BINGO VALIDATED! You won ${msg.winner?.prize ?? ''} ETB!`,
          'success',
          'BINGO!'
        );
      }

      return;
    }

    if (!msg.ok && msg.reason) {
      playSfx('error');
      showActionResponse(msg.reason, 'error');
    }
  }

  function handleStateUpdate(msg) {
    if (!msg.state) return;

    const prevRound = gameState ? gameState.roundNumber : null;
    const prevPhase = gameState ? gameState.phase : null;

    gameState = msg.state;

    serverTimeOffset = gameState.serverTime
      ? gameState.serverTime - Date.now()
      : 0;

    if (Array.isArray(gameState.cards) && gameState.cards.length > 0) {
      cachedCards = gameState.cards;
    }
    if (Array.isArray(gameState.nextRoundCards) && gameState.nextRoundCards.length > 0) {
      cachedNextRoundCards = gameState.nextRoundCards;
    }

    if (gameState.me) {
      toggleClass(els.authModal, 'hidden', true);

      // setText(els.playerNameDisplay, gameState.me.name || 'Player');

      setText(
        els.balanceDisplay,
        `${Number(gameState.me.balance || 0).toFixed(2)} ETB`
      );

      setText(
        els.bonusDisplay,
        `${Number(gameState.me.bonusBalance || 0).toFixed(2)} ETB`
      );

      if (Array.isArray(gameState.me.daubed)) {
        localDaubs = new Set(gameState.me.daubed);
      }
    }

    if (prevRound !== gameState.roundNumber) {
      nextRoundSelectionMode = false;
      localDaubs = new Set(['2,2']);
      lastAnnouncedMinMissing = null;
      lastBallCount = 0;

      if (prevRound !== null) {
        const cardCount = gameState.config?.cardCount ?? 100;
        showToast(
          `Round #${gameState.roundNumber} opened with ${cardCount} fresh Bingo cards!`,
          'info'
        );
      }
    }

    const roundStarted =
      prevPhase !== gameState.phase && msg.eventType === 'ROUND_STARTED';
    const joinedActiveRound =
      msg.eventType === 'JOINED' &&
      gameState.phase === 'PLAYING' &&
      Boolean(gameState.me?.cardId);
    if (roundStarted || joinedActiveRound) {
      const walletIsOpen = !$('walletPage')?.classList.contains('hidden');
      const userHasActiveRoundCard =
        gameState.phase === 'PLAYING' && Boolean(gameState.me?.cardId);
      if (!walletIsOpen || userHasActiveRoundCard) {
        if (gameState.phase === 'PLAYING' && gameState.me?.cardId) {
          playerViewMode = 'game';
          document.querySelector('.layout')?.classList.remove('hidden');
          $('walletPage')?.classList.add('hidden');
          document.querySelectorAll('[data-player-view]').forEach((button) => {
            button.classList.toggle('active', button.dataset.playerView === 'game');
          });
        } else if (
          (prevPhase === 'WAITING' || prevPhase === 'SELECTING') &&
          !gameState.me?.cardId
        ) {
          nextRoundSelectionMode = true;
          requestAnimationFrame(() => {
            els.selectionView?.scrollIntoView({
              behavior: 'smooth',
              block: 'start'
            });
          });
        }
      }
      if (roundStarted) {
        const drawSec =
          (gameState.config?.drawIntervalMs ?? 3000) / 1000;
        showToast(
          `Selection closed! Drawing a ball every ${drawSec} seconds!`,
          'success'
        );
      }
    }

    if (prevPhase === 'PLAYING' && gameState.phase === 'FINISHED') {
      void loadAverageHistoricalDrawCount();
      nextRoundSelectionMode = false;
      if ($('walletPage')?.classList.contains('hidden')) {
        requestAnimationFrame(() => {
          showPlayerView('cards');
        });
      }
    }

    const drawnCount = (gameState.drawnNumbers || []).length;

    if (
      msg.eventType === 'BALL_DRAWN' &&
      drawnCount > lastBallCount &&
      !(gameState.phase === 'PLAYING' && !gameState.me?.cardId)
    ) {
      lastBallCount = drawnCount;
      playSfx('ball');

      if (gameState.latestBall) {
        speakAmharicBall(gameState.latestBall.number);
      }
    } else if (
      msg.eventType === 'BALL_DRAWN' &&
      drawnCount > lastBallCount
    ) {
      lastBallCount = drawnCount;
    }

    if (
      msg.eventType === 'WINNER_ANNOUNCED' &&
      gameState.winner &&
      gameState.me?.cardId
    ) {
      playSfx('bingo');

      speakAmharic(
        'ቢንጎ! አሸናፊ ተገኝቷል!',
        'Bingo! Ashenafi tegegntual!'
      );

      launchConfetti();
    }

    if (
      autoDaub &&
      gameState.phase === 'PLAYING' &&
      gameState.me?.cardId
    ) {
      applyAutoDaub();
    }

    renderAll();
  }

  function applyAutoDaub() {
    if (!gameState?.me?.cardId) return;

    const card = cachedCards.find(
      (c) => c.id === gameState.me.cardId
    );

    if (!card || !Array.isArray(card.grid)) return;

    const drawnSet = new Set(gameState.drawnNumbers || []);

    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        const val = card.grid[r][c];
        const key = `${r},${c}`;

        if (
          (val === 'FREE' || drawnSet.has(val)) &&
          !localDaubs.has(key)
        ) {
          localDaubs.add(key);

          send({
            type: 'TOGGLE_DAUB',
            row: r,
            col: c
          });
        }
      }
    }
  }

  function renderAll() {
    if (!gameState) return;

    setText(els.roundNumber, `#${gameState.roundNumber}`);
    setText(els.phaseBadge, gameState.phase);
    const appName = gameState.config?.appName || 'Bingo 75';
    setText(els.appBrandName, `♛ ${appName}`);
    document.title = `${appName} — Live Multiplayer`;

    if (els.phaseBadge) {
      els.phaseBadge.className =
        `phase-badge phase-${gameState.phase}`;
    }

    renderPotStrip();
    // renderRoundProgress();

    const showSelection = playerViewMode === 'cards';
    const showPlay = playerViewMode === 'game';
    toggleClass(els.selectionView, 'hidden', !showSelection);
    toggleClass(els.playView, 'hidden', !showPlay);

    if (!showSelection) {
      closeCardPreview();
    } else if (previewingCardId !== null) {
      renderCardPreviewModal();
    }

    if (showSelection) {
      renderSelectionView();
    }
    if (showPlay) {
      renderPlayView();
    }
    renderWinnerBanner();

    renderSidebar();
    updateCountdowns();
  }

  function renderPotStrip() {
    const cfg = gameState.config || {};

    const pot = gameState.pot || {
      entryFee: 10,
      playerCount: 0,
      totalIncome: 0,
      winnerPrize: 0,
      houseCut: 0
    };

    const winPct = 100 ;

    // Subtitle was removed from the new HTML, so this is optional.
    const subtitleEl = document.querySelector('.subtitle');

    if (subtitleEl) {
      subtitleEl.textContent =
        `${cfg.cardCount ?? 100} Cards • ${pot.entryFee} ETB Entry • Winner Takes ${winPct}% • Single-Round Arena`;
    }

    if (els.headerWinnerPrize) {
      els.headerWinnerPrize.textContent =
        `${Number(pot.winnerPrize || 0).toFixed(2)} ETB`;
    }
    const showWinnerPrize =
      Boolean(gameState.me?.cardId) || gameState.phase === 'SELECTING';
    toggleClass(els.winnerPrizeMetric, 'hidden', !showWinnerPrize);

    // potIncome and potHouse were removed from the HTML.
    // They are intentionally not accessed here.
  }

  function renderSelectionView() {
    const cfg = gameState.config || {};
    const isNextRound =
      gameState.phase === 'PLAYING' ||
      gameState.phase === 'FINISHED';
    const myCardId = isNextRound
      ? gameState.me?.nextRoundCardId || null
      : gameState.me?.cardId || null;
    const claims = isNextRound
      ? gameState.nextRoundClaims || {}
      : gameState.claims || {};
    const selectionCards = isNextRound ? cachedNextRoundCards : cachedCards;
    const claimedCount = Object.keys(claims).length;
    const minPlayers = cfg.minPlayers ?? 2;
    const entryFee = cfg.entryFee ?? 10;
    const cardCount = cfg.cardCount ?? selectionCards.length;
    const waitSec = Math.round(
      (cfg.selectionDurationMs ?? 60000) / 1000
    );

    const isSpectatingActiveRound =
      gameState.phase === 'PLAYING' && !gameState.me?.cardId;
    toggleClass(
      els.selectionHero,
      'hidden',
      gameState.phase === 'WAITING'
    );

    setText(
      els.cardsClaimedCount,
      `${claimedCount} / ${selectionCards.length} claimed`
    );

    if (isSpectatingActiveRound) {
      setText(els.selectionHeading, 'Next Round — Card Selection');
      setText(
        els.selectionSubtext,
        `An ongoing round is in progress. Select a card for the next round now (${entryFee} ETB). You can also choose a card while waiting; no live draw information is shown in this spectator view.`
      );
    } else if (isNextRound) {
      setText(els.selectionHeading, 'Hold a Card for the Next Round');
      setText(
        els.selectionSubtext,
        `Browse the next-round cards and hold one now (${entryFee} ETB).`
      );
    } else if (gameState.phase === 'WAITING') {
      setText(
        els.selectionHeading,
        `Waiting for Players (${claimedCount} / ${minPlayers} needed ready)`
      );

      setText(
        els.selectionSubtext,
        `Pick any card for ${entryFee} ETB. ${waitSec}s countdown starts once at least ${minPlayers} players are in.`
      );
    } else {
      setText(
        els.selectionHeading,
        `${waitSec}-Second Card Selection Active`
      );

      setText(
        els.selectionSubtext,
        `Click any available card to claim (${entryFee} ETB) or switch before the countdown hits zero.`
      );
    }

    renderCardsGrid();
  }

  function renderCardsGrid() {
    if (!els.cardsGrid) return;

    const myId = gameState.me?.id || null;
    const isNextRound =
      gameState.phase === 'PLAYING' ||
      gameState.phase === 'FINISHED';
    const claims = isNextRound
      ? gameState.nextRoundClaims || {}
      : gameState.claims || {};
    const selectionCards = isNextRound ? cachedNextRoundCards : cachedCards;

    const signature = `${isNextRound ? 'next' : 'current'}:${selectionCards.length}`;
    if (signature !== cardsGridSignature) {
      cardsGridSignature = signature;
      const fragment = document.createDocumentFragment();
      cardGridElements = new Map();

      for (const card of selectionCards) {
        const cardEl = document.createElement('button');
        cardEl.type = 'button';
        cardEl.className = 'card-index-btn';

        const numSpan = document.createElement('span');
        numSpan.className = 'card-index-num';
        numSpan.textContent = String(card.id);
        cardEl.appendChild(numSpan);
        cardEl.addEventListener('click', () => openCardPreview(card.id), { passive: true });

        cardGridElements.set(card.id, cardEl);
        fragment.appendChild(cardEl);
      }

      els.cardsGrid.replaceChildren(fragment);
    }

    for (const card of selectionCards) {
      const cardEl = cardGridElements.get(card.id);
      if (!cardEl) continue;
      const claim = claims[card.id];
      const isMine = claim && myId && claim.playerId === myId;
      const isOther = claim && !isMine;

      cardEl.hidden = false;
      cardEl.className =
        `card-index-btn${isMine ? ' claimed-mine' : ''}${isOther ? ' claimed-other' : ''}`;
    }
  }

  function openCardPreview(cardId) {
    if (!els.cardPreviewModal) return;

    previewingCardId = cardId;
    renderCardPreviewModal();
    els.cardPreviewModal.classList.remove('hidden');
  }

  function closeCardPreview() {
    previewingCardId = null;
    toggleClass(els.cardPreviewModal, 'hidden', true);
  }

  function renderCardPreviewModal() {
    if (!previewingCardId || !gameState) return;
    if (!els.previewBingoGrid) return;

    const isNextRound =
      gameState.phase === 'PLAYING' ||
      gameState.phase === 'FINISHED';
    const selectionCards = isNextRound
      ? cachedNextRoundCards
      : cachedCards;
    const card = selectionCards.find(
      (c) => c.id === previewingCardId
    );

    if (!card) return;

    const myId = gameState.me?.id || null;
    const claims = isNextRound
      ? gameState.nextRoundClaims || {}
      : gameState.claims || {};
    const claim = claims[card.id];
    const isMine = claim && myId && claim.playerId === myId;
    const isOther = claim && !isMine;
    const entryFee = gameState.config?.entryFee ?? 10;

    const totalBal =
      gameState.me?.totalBalance ??
      ((gameState.me?.balance || 0) +
        (gameState.me?.bonusBalance || 0));

    const heldCardId = isNextRound
      ? gameState.me?.nextRoundCardId
      : gameState.me?.cardId;
    const hasInsufficientFunds =
      !heldCardId && totalBal < entryFee;

    setText(els.previewCardTitle, `Card #${card.id}`);

    setText(
      els.previewCardStatus,
      isMine
        ? isNextRound
          ? 'Held for Next Round'
          : 'Your Current Card'
        : isOther
          ? `Claimed by ${claim.playerName}`
          : hasInsufficientFunds
            ? 'Insufficient Balance'
            : 'Available'
    );

    setText(
      els.previewCardSubtext,
      isMine
        ? gameState.phase === 'PLAYING'
          ? 'This card is held for the next round.'
          : 'This card is currently locked in for you.'
        : isOther
          ? 'This card is already taken by another player. Go back to pick another card.'
          : hasInsufficientFunds
            ? `You need ${entryFee} ETB to join (current total: ${totalBal.toFixed(2)} ETB). Deposit via the Telegram bot to play.`
            : heldCardId
              ? 'Switch to this card at no extra fee and return to the waiting area.'
              : `Select this card (${entryFee} ETB entry) and return to the waiting area.`
    );

    if (els.previewSelectBtn) {
      els.previewSelectBtn.disabled =
        Boolean(isOther || isMine || hasInsufficientFunds);

      els.previewSelectBtn.textContent =
        isMine
          ? 'Already Selected'
          : isOther
            ? 'Unavailable'
            : hasInsufficientFunds
              ? `Need ${entryFee} ETB`
              : 'Select This Card';
    }

    if (els.previewCancelBtn) {
      els.previewCancelBtn.textContent = 'Cancel';
    }

    els.previewBingoGrid.innerHTML = '';

    LETTERS.forEach((letter, idx) => {
      const head = document.createElement('div');
      head.className = `large-col-head ${BALL_CLASSES[idx]}`;
      head.textContent = letter;
      els.previewBingoGrid.appendChild(head);
    });

    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        const val = card.grid[r][c];
        const cell = document.createElement('div');

        cell.className =
          `large-cell${val === 'FREE' ? ' free' : ''}`;

        cell.textContent = val;
        els.previewBingoGrid.appendChild(cell);
      }
    }
  }

  function renderPlayView() {
    if (gameState.phase !== 'PLAYING') {
      const notice = {
        WAITING: {
          title: 'No game is active yet',
          message: 'The server is waiting for players. Go to Cards and choose a card; the game starts once enough players have joined.'
        },
        SELECTING: {
          title: 'Card selection is in progress',
          message: 'The game has not started yet. Go back to Cards and choose or manage your card before the selection timer ends.'
        },
        FINISHED: {
          title: 'This round has ended',
          message: 'There is no active game right now. Go to Cards to choose or hold a card for the next round.'
        }
      }[gameState.phase] || {
        title: 'No active game',
        message: 'Go to Cards to choose a card for the next round.'
      };

      setText(els.gamePhaseNoticeTitle, notice.title);
      setText(els.gamePhaseNoticeText, notice.message);
      toggleClass(els.gameUnavailableNotice, 'hidden', false);
      toggleClass(els.playGrid, 'hidden', true);
      return;
    }

    toggleClass(els.gameUnavailableNotice, 'hidden', true);
    toggleClass(els.playGrid, 'hidden', false);

    if (!gameState.me?.cardId) {
      document.querySelector('.caller-card')?.classList.add('hidden');
      els.myCardContainer?.classList.add('hidden');
      els.spectatorNotice?.classList.remove('hidden');
      renderMasterBoard();
      return;
    }
    document.querySelector('.caller-card')?.classList.remove('hidden');
    els.myCardContainer?.classList.remove('hidden');
    els.spectatorNotice?.classList.add('hidden');
    renderCaller();
    renderMyCard();
    renderMasterBoard();
  }

  function renderCaller() {
    const drawn = gameState.drawnNumbers || [];
    const latest = gameState.latestBall;
    const drawnCount = Math.min(drawn.length, 75);

    setText(els.drawCountText, `${drawn.length} / 75 Drawn`);
    els.roundProgressTrack?.setAttribute('aria-valuenow', String(drawnCount));

    if (els.roundProgressBar) {
      els.roundProgressBar.style.transform = `scaleX(${drawnCount / 75})`;
    }
    if (latest && els.currentBall) {
      const colIdx = getBallColIndex(latest.number);

      els.currentBall.className =
        `hero-ball ${BALL_CLASSES[colIdx]} pop`;

      els.currentBall.innerHTML = `
        <span class="ball-letter">${LETTERS[colIdx]}</span>
        <span class="ball-num">${latest.number}</span>
      `;
      els.currentBall.classList.remove('pop');
      void els.currentBall.offsetWidth;
      els.currentBall.classList.add('pop');

      if (window.AmharicBingo && els.amharicCallText) {
        if (currentLanguage() === 'am') {
          const call = window.AmharicBingo.formatAmharicCall(latest.number);
          els.amharicCallText.textContent = `${call.amharicText} (${call.phoneticText})`;
        } else {
          els.amharicCallText.textContent = `${LETTERS[getBallColIndex(latest.number)]}-${latest.number}`;
        }
      }
    } else {
      if (els.currentBall) {
        els.currentBall.className = 'hero-ball empty';

        els.currentBall.innerHTML = `
          <span class="ball-letter">–</span>
          <span class="ball-num">--</span>
        `;
      }

      setText(
        els.amharicCallText,
        currentLanguage() === 'am' ? 'ቁጥር በመጠበቅ ላይ...' : 'Waiting for the next ball...'
      );
    }

    if (!els.recentBalls) return;

    const recent = drawn.slice(-6).reverse();
    els.recentBalls.innerHTML = '';

    for (const num of recent) {
      const colIdx = getBallColIndex(num);
      const chip = document.createElement('span');

      chip.className = `recent-chip ${BALL_CLASSES[colIdx]}`;
      chip.textContent = `${LETTERS[colIdx]}-${num}`;

      els.recentBalls.appendChild(chip);
    }
  }

  function renderRoundProgress() {
    const drawnCount = Math.min(
      Math.max((gameState.drawnNumbers || []).length, 0),
      75
    );
    setText(els.drawCountText, `${drawnCount} / 75 Drawn`);
    els.roundProgressTrack?.setAttribute('aria-valuenow', String(drawnCount));
    if (els.roundProgressBar) {
      els.roundProgressBar.style.transform = `scaleX(${drawnCount / 75})`;
    }
  }

  function renderMyCard() {
    const myCardId = gameState.me?.cardId || null;

    if (!myCardId) {
      toggleClass(els.myCardContainer, 'hidden', true);
      toggleClass(els.spectatorNotice, 'hidden', false);
      if (gameState.phase === 'PLAYING') {
        const estimatedSeconds = estimateCurrentRoundRemainingSeconds();
        setText(
          els.spectatorNoticeText,
          `An ongoing round is in progress. Estimated wait until the next card-selection period: ${formatEstimatedWait(estimatedSeconds)}. You can still select a card for the next round below.`
        );
      } else {
        setText(
          els.spectatorNoticeText,
          'Only one round runs at a time. Watch the live draw and select a card for the next round while this round is active.'
        );
      }
      return;
    }

    toggleClass(els.myCardContainer, 'hidden', false);
    toggleClass(els.spectatorNotice, 'hidden', true);

    setText(els.myCardTitle, `Your Card #${myCardId}`);

    const card = cachedCards.find(
      (c) => c.id === myCardId
    );

    if (!card || !els.myBingoGrid) return;

    const drawnSet = new Set(gameState.drawnNumbers || []);

    const minMissing =
      gameState.phase === 'PLAYING'
        ? getCardMinMissing(card, gameState.drawnNumbers)
        : 5;

    if (
      gameState.phase === 'PLAYING' &&
      minMissing === 0
    ) {
      setText(els.proximityBadge, 'BINGO READY! ⚡');

      if (els.proximityBadge) {
        els.proximityBadge.className = 'proximity-badge ready';
      }

      els.myCardContainer?.classList.add('bingo-ready');
      els.myCardContainer?.classList.remove('one-away');
      els.claimBingoBtn?.classList.add('ready-pulse');
    } else if (
      gameState.phase === 'PLAYING' &&
      minMissing === 1
    ) {
      setText(els.proximityBadge, '1 AWAY! 🔥');

      if (els.proximityBadge) {
        els.proximityBadge.className = 'proximity-badge';
      }

      els.myCardContainer?.classList.add('one-away');
      els.myCardContainer?.classList.remove('bingo-ready');
      els.claimBingoBtn?.classList.remove('ready-pulse');

      if (lastAnnouncedMinMissing !== 1) {
        lastAnnouncedMinMissing = 1;
        playSfx('oneAway');
      }
    } else {
      toggleClass(els.proximityBadge, 'hidden', true);

      els.myCardContainer?.classList.remove(
        'one-away',
        'bingo-ready'
      );

      els.claimBingoBtn?.classList.remove('ready-pulse');
      lastAnnouncedMinMissing = null;
    }

    const winningCellSet = new Set();

    if (gameState.winner?.cardId === myCardId) {
      for (const [r, c] of gameState.winner.winningCells || []) {
        winningCellSet.add(`${r},${c}`);
      }
    }

    const cardSignature = card.grid.map((row) => row.join(',')).join('|');
    if (
      els.myBingoGrid.dataset.cardId !== String(card.id) ||
      els.myBingoGrid.dataset.cardSignature !== cardSignature ||
      els.myBingoGrid.children.length !== 30
    ) {
      els.myBingoGrid.replaceChildren();
      els.myBingoGrid.dataset.cardId = String(card.id);
      els.myBingoGrid.dataset.cardSignature = cardSignature;

      LETTERS.forEach((letter, idx) => {
        const head = document.createElement('div');
        head.className = `large-col-head ${BALL_CLASSES[idx]}`;
        head.textContent = letter;
        els.myBingoGrid.appendChild(head);
      });

      for (let r = 0; r < 5; r++) {
        for (let c = 0; c < 5; c++) {
          const cell = document.createElement('button');
          const val = card.grid[r][c];
          cell.type = 'button';
          cell.dataset.row = String(r);
          cell.dataset.col = String(c);
          cell.textContent = val;
          cell.addEventListener('click', () => {
            const row = Number(cell.dataset.row);
            const col = Number(cell.dataset.col);
            const key = `${row},${col}`;
            if (localDaubs.has(key)) localDaubs.delete(key);
            else {
              localDaubs.add(key);
              playSfx('daub');
            }
            send({ type: 'TOGGLE_DAUB', row, col });
            renderMyCard();
          });
          els.myBingoGrid.appendChild(cell);
        }
      }
    }

    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        const val = card.grid[r][c];
        const key = `${r},${c}`;
        const isFree = val === 'FREE';
        const isDaubed = isFree || localDaubs.has(key);
        const isMatchable = !isFree && !isDaubed && drawnSet.has(val) && gameState.phase === 'PLAYING';
        const isWinning = winningCellSet.has(key);
        const cell = els.myBingoGrid.children[5 + r * 5 + c];
        cell.className =
          `large-cell${isFree ? ' free' : ''}` +
          `${isDaubed ? ' daubed' : ''}` +
          `${isMatchable ? ' matchable' : ''}` +
          `${isWinning ? ' winning-cell' : ''}`;
        cell.disabled = gameState.phase !== 'PLAYING' || isFree;
      }
    }

    updateClaimButton();
  }

  function renderMasterBoard() {
    if (!els.masterBoard) return;

    const drawnSet = new Set(gameState.drawnNumbers || []);
    const latestNum = gameState.latestBall?.number ?? null;

    if (els.masterBoard.children.length !== 5) {
      els.masterBoard.replaceChildren();
      for (let rowIdx = 0; rowIdx < 5; rowIdx++) {
        const rowEl = document.createElement('div');
        rowEl.className = 'master-row';
        const letterEl = document.createElement('div');
        letterEl.className = `master-letter ${BALL_CLASSES[rowIdx]}`;
        letterEl.textContent = LETTERS[rowIdx];
        rowEl.appendChild(letterEl);
        const start = rowIdx * 15 + 1;
        for (let n = start; n < start + 15; n++) {
          const numEl = document.createElement('div');
          numEl.className = 'master-num';
          numEl.textContent = n;
          rowEl.appendChild(numEl);
        }
        els.masterBoard.appendChild(rowEl);
      }
    }

    for (let n = 1; n <= 75; n++) {
      const numEl = els.masterBoard.children[Math.floor((n - 1) / 15)].children[((n - 1) % 15) + 1];
      const isDrawn = drawnSet.has(n);
      const isLatest = n === latestNum;
      numEl.className = `master-num${isDrawn ? ' drawn' : ''}${isLatest ? ' latest' : ''}`;
    }
  }

  function renderWinnerBanner() {
    if (!els.winnerBanner) return;

    if (
      gameState.phase !== 'FINISHED' ||
      !gameState.me?.cardId
    ) {
      els.winnerBanner.classList.add('hidden');
      return;
    }

    if (dismissedWinnerRound === gameState.roundNumber) {
      els.winnerBanner.classList.add('hidden');
      return;
    }

    const wasHidden = els.winnerBanner.classList.contains('hidden');
    els.winnerBanner.classList.remove('hidden');
    if (wasHidden) requestAnimationFrame(() => els.winnerCloseBtn?.focus());

    if (gameState.winner) {
      const w = gameState.winner;

      setText(els.winnerTag, 'SERVER VALIDATED WINNER');

      setText(
        els.winnerTitle,
        `🏆 ${w.playerName} Wins ${Number(w.prize || 0).toFixed(2)} ETB!`
      );

      const winningLine = currentLanguage() === 'am' && window.AmharicBingo
        ? window.AmharicBingo.translateUiText(w.winningLine)
        : w.winningLine;
      setText(
        els.winnerDetails,
        `Card #${w.cardId} verified (${winningLine}) after ${w.drawnCount} balls. Round pot: ${Number(w.totalIncome || 0).toFixed(2)} ETB.`
      );

      const winnerKey = `${gameState.roundNumber}:${w.cardId}:${w.playerId}`;
      if (els.winnerCardPreview?.dataset.winnerKey !== winnerKey) {
      const winSet = new Set(
        (w.winningCells || []).map(
          ([r, c]) => `${r},${c}`
        )
      );

      const table = document.createElement('div');
      table.className = 'mini-bingo-table';

      for (const letter of LETTERS) {
        const lh = document.createElement('div');

        lh.className = 'mini-head-cell';
        lh.textContent = letter;

        table.appendChild(lh);
      }

      if (w.card?.grid) {
        for (let r = 0; r < 5; r++) {
          for (let c = 0; c < 5; c++) {
            const val = w.card.grid[r][c];
            const cell = document.createElement('div');
            const isWinCell = winSet.has(`${r},${c}`);

            cell.className =
              `mini-cell${val === 'FREE' ? ' free' : ''}${isWinCell ? ' winning-cell' : ''}`;

            if (isWinCell) {
              cell.style.background = '#20a464';
              cell.style.color = '#ffffff';
              cell.style.fontWeight = '900';
            }

            cell.textContent = val;
            table.appendChild(cell);
          }
        }
      }

      if (els.winnerCardPreview) {
        els.winnerCardPreview.innerHTML =
          `<div class="mini-card-head"><span>Winner Card #${w.cardId}</span></div>`;

        els.winnerCardPreview.appendChild(table);
        els.winnerCardPreview.dataset.winnerKey = winnerKey;
        els.winnerCardPreview.classList.remove('hidden');
      }
      }
    } else {
      setText(els.winnerTag, 'ROUND COMPLETE');
      setText(els.winnerTitle, 'No Winner This Round');

      setText(
        els.winnerDetails,
        gameState.finishReason || 'Entry fees refunded.'
      );

      toggleClass(els.winnerCardPreview, 'hidden', true);
    }
  }

  function dismissWinnerBanner() {
    if (gameState?.phase === 'FINISHED') {
      dismissedWinnerRound = gameState.roundNumber;
    }
    toggleClass(els.winnerBanner, 'hidden', true);
  }

  els.winnerCloseBtn?.addEventListener('click', () => {
    dismissWinnerBanner();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && gameState?.phase === 'FINISHED' && !els.winnerBanner?.classList.contains('hidden')) {
      dismissWinnerBanner();
    }
  });

  function renderSidebar() {
    if (els.activityFeed) {
      els.activityFeed.innerHTML = '';

      for (const item of (gameState.activityLog || []).filter(
        (entry) => !/\bhouse\b/i.test(entry.message || '')
      )) {
        const li = document.createElement('li');

        li.className =
          `activity-item ${item.kind || 'info'}`;

        li.textContent = item.message;
        els.activityFeed.appendChild(li);
      }
    }
  }

  function updateCountdowns() {
    if (!gameState) return;

    const isActivePlayer = Boolean(gameState.me?.cardId);
    const hideNextBallTimer =
      gameState.phase === 'PLAYING' && !isActivePlayer;
    toggleClass(els.timerPill, 'hidden', hideNextBallTimer);
    if (hideNextBallTimer) return;

    const nowServer = Date.now() + serverTimeOffset;
    const cfg = gameState.config || {};
    const timers = gameState.timers || {};

    if (gameState.phase !== 'PLAYING') {
      els.nextDrawProgressTrack?.setAttribute('aria-valuenow', '0');
      if (els.nextDrawProgressBar) {
        els.nextDrawProgressBar.style.transform = 'scaleX(0)';
      }
    }

    if (gameState.phase === 'WAITING') {
      setText(els.timerLabel, 'Selection');

      setText(
        els.timerValue,
        formatMmSs(cfg.selectionDurationMs ?? 60000)
      );

      toggleClass(els.timerPill, 'urgent', false);
      setWidth(els.selectionProgressBar, '100%');

      return;
    }

    if (
      gameState.phase === 'SELECTING' &&
      timers.selectionEndsAt
    ) {
      const duration = cfg.selectionDurationMs ?? 60000;

      const remaining = Math.max(
        0,
        timers.selectionEndsAt - nowServer
      );

      const pct = Math.min(
        100,
        (remaining / duration) * 100
      );

      setText(els.timerLabel, 'Starts In');
      setText(els.timerValue, formatMmSs(remaining));

      toggleClass(
        els.timerPill,
        'urgent',
        remaining <= 15000
      );

      setWidth(
        els.selectionProgressBar,
        `${pct}%`
      );

      return;
    }

    if (gameState.phase === 'PLAYING') {
      toggleClass(els.timerPill, 'urgent', false);
      setText(els.timerLabel, 'Next Ball');

      if (timers.nextDrawAt) {
        const drawInterval = cfg.drawIntervalMs ?? 3000;

        const remaining = Math.max(
          0,
          timers.nextDrawAt - nowServer
        );

        const ratio = Math.min(
          1,
          Math.max(
            0,
            (drawInterval - remaining) / drawInterval
          )
        );
        els.nextDrawProgressTrack?.setAttribute(
          'aria-valuenow',
          String(Math.round(ratio * 100))
        );
        if (els.nextDrawProgressBar) {
          els.nextDrawProgressBar.style.transform = `scaleX(${ratio})`;
        }

        const sec = (remaining / 1000).toFixed(1);

        setText(els.timerValue, `${sec}s`);
        setText(els.nextBallCountdown, `Next ball in ${sec}s`);

        if (els.ringProgress) {
          els.ringProgress.style.strokeDashoffset =
            String(RING_CIRCUMFERENCE * (1 - ratio));
        }
      } else {
        els.nextDrawProgressTrack?.setAttribute('aria-valuenow', '100');
        if (els.nextDrawProgressBar) {
          els.nextDrawProgressBar.style.transform = 'scaleX(1)';
        }
        setText(els.timerValue, '0.0s');
        setText(els.nextBallCountdown, 'Final ball window');

        if (els.ringProgress) {
          els.ringProgress.style.strokeDashoffset = '0';
        }
      }

      return;
    }

    if (
      gameState.phase === 'FINISHED' &&
      timers.resetAt
    ) {
      toggleClass(els.timerPill, 'urgent', false);

      const remaining = Math.max(
        0,
        timers.resetAt - nowServer
      );
      if (remaining === 0) dismissWinnerBanner();

      const sec = Math.max(
        0,
        Math.ceil(remaining / 1000)
      );

      setText(els.timerLabel, 'Next Round');
      setText(els.timerValue, `${sec}s`);

      setText(
        els.nextRoundNote,
        `Next round starts in ${sec}s with ${gameState.config?.cardCount ?? 100} new cards...`
      );
    }
  }

  // =====================================
  // EVENT LISTENERS
  // =====================================

  els.soundToggleBtn?.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    setText(els.soundToggleBtn.querySelector('span'), soundEnabled ? 'volume_up' : 'volume_off');
    els.soundToggleBtn.setAttribute('aria-pressed', String(soundEnabled));
  });

  els.voiceToggleBtn?.addEventListener('click', () => {
    voiceEnabled = !voiceEnabled;
    if (voiceEnabled) primeSpeech();

    setText(els.voiceToggleBtn.querySelector('span'), voiceEnabled ? 'record_voice_over' : 'voice_over_off');
    els.voiceToggleBtn.setAttribute('aria-pressed', String(voiceEnabled));

    if (!voiceEnabled) {
      stopBallAudio();
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    }
  });

  ['pointerdown', 'touchend', 'keydown'].forEach((eventName) => {
    document.addEventListener(eventName, primeSpeech, { once: true, passive: true });
  });

  els.themeToggleBtn?.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  });

  els.languageToggleBtn?.addEventListener('click', () => {
    if (!window.AmharicBingo) return;
    window.AmharicBingo.setUiLanguage(currentLanguage() === 'am' ? 'en' : 'am');
  });

  window.addEventListener('bingo:languagechange', (event) => {
    updateLanguageControl(event.detail?.language);
    if (gameState) renderAll();
  });

  els.randomCardBtn?.addEventListener('click', () => {
    if (!gameState) return;
    const isNextRound = gameState.phase === 'PLAYING' || gameState.phase === 'FINISHED';
    const selectionCards = isNextRound ? cachedNextRoundCards : cachedCards;
    const claims = isNextRound ? gameState.nextRoundClaims || {} : gameState.claims || {};
    const availableCards = selectionCards.filter((card) => !claims[card.id]);
    if (!availableCards.length) {
      showToast('No available cards right now.', 'info');
      return;
    }
    const card = availableCards[Math.floor(Math.random() * availableCards.length)];
    openCardPreview(card.id);
  });

  els.autoDaubCheckbox?.addEventListener('change', (e) => {
    autoDaub = e.target.checked;

    if (autoDaub && gameState?.phase === 'PLAYING') {
      applyAutoDaub();
      renderMyCard();
    }
  });

  els.previewSelectBtn?.addEventListener('click', () => {
    if (!previewingCardId) return;

    send({
      type: 'SELECT_CARD',
      cardId: previewingCardId
    });
  });

  els.previewCancelBtn?.addEventListener('click', () => {
    if (!previewingCardId || !gameState) {
      closeCardPreview();
      return;
    }
    const isNextRound = gameState.phase === 'PLAYING' || gameState.phase === 'FINISHED';
    const claims = isNextRound ? gameState.nextRoundClaims || {} : gameState.claims || {};
    const claim = claims[previewingCardId];
    if (claim && claim.playerId === gameState.me?.id) {
      send({ type: 'RELEASE_CARD' });
    } else {
      closeCardPreview();
    }
  });

  els.cardPreviewModal?.addEventListener('click', (e) => {
    if (e.target === els.cardPreviewModal) {
      closeCardPreview();
    }
  });

  $('closePlayerPopupAd')?.addEventListener('click', () => {
    $('playerPopupAd').classList.add('hidden');
  });
  $('actionResponseClose')?.addEventListener('click', () => {
    $('actionResponseModal')?.classList.add('hidden');
  });
  $('actionResponseModal')?.addEventListener('click', (event) => {
    if (event.target === $('actionResponseModal')) {
      $('actionResponseModal').classList.add('hidden');
    }
  });
  $('closePlayerBannerAd')?.addEventListener('click', () => {
    const banner = document.querySelector('#playerBannerAd[data-ad-id]');
    dismissedBannerAdId = banner?.dataset.adId || dismissedBannerAdId;
    $('playerBannerAd').classList.add('hidden');
  });

  els.claimBingoBtn?.addEventListener('click', () => {
    if (claimPending) return;
    claimPending = true;
    updateClaimButton();
    showToast('Checking your BINGO claim...', 'info');
    if (!send({ type: 'CLAIM_BINGO' })) {
      resetClaimPending();
    }
  });

  async function authorizedFetch(url, options = {}) {
    const token = sessionStorage.getItem('bingo_auth_token') || '';
    const headers = new Headers(options.headers || {});
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const response = await fetch(url, { ...options, headers });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) {
      throw new Error(data.reason || 'Request failed.');
    }
    return data;
  }

  async function loadWalletPage() {
    try {
      const [meData, transactionData, publicConfigData] = await Promise.all([
        authorizedFetch('/api/me'),
        authorizedFetch('/api/transactions'),
        fetch('/api/public-config').then(async (response) => {
          const data = await response.json().catch(() => ({}));
          if (!response.ok || data.ok === false) throw new Error(data.reason || 'Could not load wallet requirements.');
          return data;
        })
      ]);
      const user = meData.user;
      const publicConfig = publicConfigData.config || {};
      const minDeposit = Number(publicConfig.minDeposit ?? 1);
      const minWithdraw = Number(publicConfig.minWithdraw ?? 1);
      setText($('walletCashBalance'), `${Number(user.balance || 0).toFixed(2)} ETB`);
      setText($('walletBonusBalance'), `${Number(user.bonusBalance || 0).toFixed(2)} ETB`);
      setText($('walletTotalBalance'), `${Number(user.totalBalance || 0).toFixed(2)} ETB`);

      const depositAmount = $('walletDepositForm')?.elements.namedItem('amount');
      const withdrawAmount = $('walletWithdrawForm')?.elements.namedItem('amount');
      if (depositAmount) depositAmount.min = String(minDeposit);
      if (withdrawAmount) withdrawAmount.min = String(minWithdraw);
      setText(
        $('walletDepositInstructions'),
        String(publicConfig.depositInstructions || '').trim() || 'Deposit instructions are not available yet. Please contact support before sending a payment.'
      );
      setText($('walletWithdrawMinimum'), `Minimum withdrawal: ${minWithdraw.toFixed(2)} ETB`);
      const depositMinNote = $('walletDepositMinimum');
      if (depositMinNote) setText(depositMinNote, `Minimum deposit: ${minDeposit.toFixed(2)} ETB`);

      const tbody = $('walletTransactionsBody');
      tbody.replaceChildren();
      const recentTransactions = (transactionData.transactions || []).slice(0, 10);
      if (!recentTransactions.length) {
        const row = document.createElement('tr');
        const cellElement = document.createElement('td');
        cellElement.colSpan = 5;
        cellElement.textContent = 'No transactions yet.';
        row.append(cellElement);
        tbody.append(row);
        return;
      }
      for (const tx of recentTransactions) {
        const row = document.createElement('tr');
        [new Date(tx.time).toLocaleString(), tx.type, tx.status || 'COMPLETED', `${Number(tx.amount || 0).toFixed(2)} ETB`, tx.note || '—']
          .forEach((value) => {
            const td = document.createElement('td');
            td.textContent = value;
            row.append(td);
          });
        tbody.append(row);
      }
    } catch (error) {
      showToast(error.message || 'Could not load wallet.', 'error');
    }
  }

  function showPlayerView(view) {
    const layout = document.querySelector('.layout');
    const walletPage = $('walletPage');
    document.querySelectorAll('[data-player-view]').forEach((button) => {
      button.classList.toggle('active', button.dataset.playerView === view);
    });
    if (view === 'wallet') {
      layout.classList.add('hidden');
      walletPage.classList.remove('hidden');
      loadWalletPage();
      window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
    } else {
      walletPage.classList.add('hidden');
      layout.classList.remove('hidden');
      playerViewMode = view;
      renderAll();
      window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
    }
  }

  document.querySelectorAll('[data-player-view]').forEach((button) => {
    button.addEventListener('click', () => {
      showPlayerView(button.dataset.playerView);
    });
  });

  els.gameUnavailableCardsBtn?.addEventListener('click', () => {
    showPlayerView('cards');
  });

  $('walletRefreshBtn')?.addEventListener('click', loadWalletPage);

  $('walletDepositForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submitButton = form.querySelector('[type="submit"]');
    const formData = new FormData(form);
    const processingModal = $('actionResponseModal');
    submitButton.disabled = true;
    submitButton.classList.add('loading');
    submitButton.querySelector('.wallet-btn-label').textContent = 'Processing...';
    setText($('walletDepositStatus'), 'Validating deposit...');
    showActionResponse(
      'We are processing your deposit. usually takes 1 to 15 minutes. Press OK to close this message processing will continue.',
      'info',
      'Deposit processing'
    );
    try {
      await authorizedFetch('/api/deposit', { method: 'POST', body: formData });
      setText($('walletDepositStatus'), 'Deposit validated and added to your balance.');
      showToast('Deposit validated and added to your balance.', 'success');
      if (processingModal && !processingModal.classList.contains('hidden')) {
        showActionResponse(
          'Your deposit was validated and added to your balance.',
          'success',
          'Deposit validated'
        );
      }
      form.reset();
      await loadWalletPage();
    } catch (error) {
      const message = error.message || 'Deposit failed.';
      setText($('walletDepositStatus'), message);
      showToast(message, 'error');
      if (processingModal && !processingModal.classList.contains('hidden')) {
        showActionResponse(message, 'error', 'Deposit not completed');
      }
    } finally {
      submitButton.disabled = false;
      submitButton.classList.remove('loading');
      submitButton.querySelector('.wallet-btn-label').textContent = 'Submit deposit';
    }
  });

  $('walletWithdrawForm')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submitButton = form.querySelector('[type="submit"]');
    const formData = new FormData(form);
    submitButton.disabled = true;
    submitButton.classList.add('loading');
    submitButton.querySelector('.wallet-btn-label').textContent = 'Processing...';
    setText($('walletWithdrawStatus'), 'Submitting withdrawal...');
    try {
      await authorizedFetch('/api/withdraw', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount: Number(formData.get('amount')),
          telebirrPhoneNumber: formData.get('telebirrPhoneNumber'),
          accountName: formData.get('accountName')
        })
      });
      setText($('walletWithdrawStatus'), 'Withdrawal request submitted.');
      showToast('Withdrawal request submitted.', 'success');
      form.reset();
      await loadWalletPage();
    } catch (error) {
      const message = error.message || 'Withdrawal failed.';
      setText($('walletWithdrawStatus'), message);
      showToast(message, 'error');
    } finally {
      submitButton.disabled = false;
      submitButton.classList.remove('loading');
      submitButton.querySelector('.wallet-btn-label').textContent = 'Request withdrawal';
    }
  });

  if (!document.querySelector('[data-player-view].active')) {
    document.querySelector('[data-player-view="cards"]')?.classList.add('active');
  }

  // Keep countdown and progress updates on the browser's paint cycle for smooth motion.
  let spectatorTextSecond = -1;
  let spectatorWaitRound = null;
  let spectatorWaitStartSeconds = null;
  let spectatorWaitProgressValue = 0;
  function countdownAnimationLoop() {
    updateCountdowns();

    if (
      gameState?.phase === 'PLAYING' &&
      !gameState.me?.cardId &&
      els.spectatorNotice &&
      !els.spectatorNotice.classList.contains('hidden')
    ) {
      const estimatedSeconds = estimateCurrentRoundRemainingSeconds();
      const currentSecond = Math.round(estimatedSeconds);
      const currentRound = gameState.roundNumber ?? null;
      if (spectatorWaitRound !== currentRound || spectatorWaitStartSeconds === null) {
        spectatorWaitRound = currentRound;
        spectatorWaitStartSeconds = Math.max(1, estimatedSeconds);
        spectatorWaitProgressValue = 0;
      }

      const progress = Math.min(
        100,
        Math.max(0, ((spectatorWaitStartSeconds - estimatedSeconds) / spectatorWaitStartSeconds) * 100)
      );
      spectatorWaitProgressValue = Math.max(spectatorWaitProgressValue, progress);
      toggleClass(els.spectatorWaitProgress, 'hidden', false);
      if (els.spectatorWaitProgressBar) {
        els.spectatorWaitProgressBar.style.transform = `scaleX(${spectatorWaitProgressValue / 100})`;
      }
      els.spectatorWaitProgressTrack?.setAttribute(
        'aria-valuenow',
        String(Math.round(spectatorWaitProgressValue))
      );

      if (currentSecond !== spectatorTextSecond) {
        spectatorTextSecond = currentSecond;
        setText(
          els.spectatorNoticeText,
          `An ongoing round is in progress. Estimated wait until the next card-selection period: ${formatEstimatedWait(estimatedSeconds)}. You can still select a card for the next round below.`
        );
      }
    } else {
      toggleClass(els.spectatorWaitProgress, 'hidden', true);
      spectatorWaitRound = null;
      spectatorWaitStartSeconds = null;
      spectatorWaitProgressValue = 0;
      spectatorTextSecond = -1;
    }

    requestAnimationFrame(countdownAnimationLoop);
  }
  requestAnimationFrame(countdownAnimationLoop);

  // Start the game connection.
  loadPlayerAds();
  loadAverageHistoricalDrawCount();
  setInterval(loadPlayerAds, 60000);
  connectWebSocket();
  if (new URLSearchParams(location.search).get('view') === 'wallet') {
    showPlayerView('wallet');
  }

})();
