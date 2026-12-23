const crypto = require('crypto');
const EventEmitter = require('events');
const { generateCards, formatBall, shuffle, validateBingo } = require('./bingo');
const { InMemoryDB } = require('./db');

const PHASES = {
  WAITING: 'WAITING',
  SELECTING: 'SELECTING',
  PLAYING: 'PLAYING',
  FINISHED: 'FINISHED'
};

const BOT_PLAYER_ID = 'system-bot-player';
const BOT_NAME_PREFIXES = ['abrsh', 'mekd', 'leul', 'Zara', 'nati', 'jemal', 'bro', 'Sami'];

class GameManager extends EventEmitter {
  constructor(options = {}) {
    super();
    this.db = options.db || new InMemoryDB();
    this.appName = options.appName || 'Bingo 75';
    this.cardCount = options.cardCount || 100;
    this.minPlayers = options.minPlayers ?? 2;
    this.entryFee = options.entryFee ?? 10; // 10 ETB per round
    this.houseFeeRate = options.houseFeeRate ?? 0.10; // 10% house cut
    this.selectionDurationMs = options.selectionDurationMs ?? 60_000; // 1 minute
    this.drawIntervalMs = options.drawIntervalMs ?? 3_000; // 3 seconds
    this.resetDelayMs = options.resetDelayMs ?? 10_000; // 10 seconds post-winner
    this.botEnabled = options.botEnabled ?? false;
    this.botWinChancePercent = options.botWinChancePercent ?? 0;
    this.systemBotWinPending = false;

    this.roundNumber = options.initialRoundNumber ?? 0;
    this.phase = PHASES.WAITING;
    this.cards = [];
    this.hiddenCards = [];
    this.nextRoundCards = [];
    this.nextRoundHiddenCards = [];
    this.cardClaims = new Map(); // cardId -> playerId
    this.pendingClaims = new Set(); // cardId currently awaiting DB charge
    this.pendingPlayers = new Set(); // playerId currently awaiting select/release
    this.entrySplits = new Map(); // playerId -> { bonusUsed, realUsed }
    this.nextRoundClaims = new Map();
    this.pendingNextRoundClaims = new Set();
    this.pendingNextRoundPlayers = new Set();
    this.managedBotClaimReservations = new Map();
    this.nextRoundEntrySplits = new Map();
    this.players = new Map(); // playerId -> { id, name, cardId, connected, daubed: Set<string> }

    this.ballDeck = [];
    this.drawnNumbers = [];
    this.drawnSet = new Set();

    this.roundPot = null;
    this.selectionEndsAt = null;
    this.nextDrawAt = null;
    this.resetAt = null;
    this.winner = null;
    this.finishReason = null;
    this.systemBotWinPending = false;
    this.activityLog = [];

    this.selectionTimeout = null;
    this.drawInterval = null;
    this.resetTimeout = null;
    this.pendingSettings = null;
    this.managedBots = [];
    this.managedBotSyncGeneration = 0;

    this.startNewRound({ persistRoundNumber: false });
  }

  clearTimers() {
    if (this.selectionTimeout) {
      clearTimeout(this.selectionTimeout);
      this.selectionTimeout = null;
    }
    if (this.drawInterval) {
      clearInterval(this.drawInterval);
      this.drawInterval = null;
    }
    if (this.resetTimeout) {
      clearTimeout(this.resetTimeout);
      this.resetTimeout = null;
    }
  }

  countParticipatingPlayers() {
    let count = 0;
    for (const ownerId of this.cardClaims.values()) {
      const player = this.players.get(ownerId);
      if (player?.managedBotType !== 'hidden') count++;
    }
    return count;
  }

  destroy() {
    this.managedBotSyncGeneration += 1;
    this.clearTimers();
  }

  resetSystem() {
    this.clearTimers();
    this.roundNumber = 0;
    this.phase = PHASES.WAITING;
    this.cards = [];
    this.hiddenCards = [];
    this.nextRoundCards = [];
    this.nextRoundHiddenCards = [];
    this.cardClaims.clear();
    this.nextRoundClaims.clear();
    this.pendingClaims.clear();
    this.pendingNextRoundClaims.clear();
    this.pendingPlayers.clear();
    this.pendingNextRoundPlayers.clear();
    this.entrySplits.clear();
    this.nextRoundEntrySplits.clear();
    this.players.clear();
    this.ballDeck = [];
    this.drawnNumbers = [];
    this.drawnSet.clear();
    this.roundPot = null;
    this.selectionEndsAt = null;
    this.nextDrawAt = null;
    this.resetAt = null;
    this.winner = null;
    this.finishReason = null;
    this.systemBotWinPending = false;
    this.activityLog = [];
    this.pendingSettings = null;
    this.startNewRound();
  }

  addLog(message, kind = 'info') {
    const entry = {
      id: crypto.randomUUID(),
      time: Date.now(),
      kind,
      message
    };
    this.activityLog.unshift(entry);
    if (this.activityLog.length > 50) {
      this.activityLog.length = 50;
    }
    return entry;
  }

  computePot(playerCount) {
    const totalIncome = Number((playerCount * this.entryFee).toFixed(2));
    const houseCut = Number((totalIncome * this.houseFeeRate).toFixed(2));
    const winnerPrize = Number((totalIncome - houseCut).toFixed(2));
    return {
      entryFee: this.entryFee,
      houseFeeRate: this.houseFeeRate,
      playerCount,
      totalIncome,
      houseCut,
      winnerPrize
    };
  }

  updateSettings(settings, { deferUntilNextRound = true } = {}) {
    const changed = Object.keys(settings).some((key) => this[key] !== settings[key]);
    if (!changed && !this.pendingSettings) return 'current-round';

    const canApplyNow = this.phase === PHASES.WAITING && this.cardClaims.size === 0;
    if (!deferUntilNextRound || canApplyNow) {
      Object.assign(this, settings);
      this.pendingSettings = null;
      if (
        Object.hasOwn(settings, 'botEnabled') ||
        Object.hasOwn(settings, 'botWinChancePercent')
      ) {
        this.ensureBotPlayer();
      }
      if (canApplyNow && (this.cards.length !== this.cardCount)) {
        this.cards = generateCards(this.cardCount);
      }
      this.addLog('Game settings updated.', 'system');
      this.emitUpdate('CONFIG_UPDATED');
      return 'current-round';
    }

    if (Object.keys(settings).every((key) => this[key] === settings[key])) {
      this.pendingSettings = null;
      return 'current-round';
    }

    this.pendingSettings = { ...settings };
    return 'next-round';
  }

  startNewRound({ persistRoundNumber = true } = {}) {
    this.clearTimers();
    if (this.pendingSettings) {
      Object.assign(this, this.pendingSettings);
      this.pendingSettings = null;
    }
    this.roundNumber += 1;
    if (persistRoundNumber && typeof this.db.setCurrentRoundNumber === 'function') {
      this.db.setCurrentRoundNumber(this.roundNumber).catch((error) => {
        this.addLog(`Failed to persist round #${this.roundNumber}.`, 'error');
        console.error('Failed to persist Bingo round number:', error);
      });
    }
    this.phase = PHASES.WAITING;
    const allRoundCards = generateCards(150);
    this.cards = this.nextRoundCards.length === this.cardCount
      ? this.nextRoundCards
      : allRoundCards.slice(0, this.cardCount);
    this.hiddenCards = this.nextRoundHiddenCards.length === 50
      ? this.nextRoundHiddenCards
      : allRoundCards.slice(100);
    this.nextRoundCards = generateCards(this.cardCount);
    this.nextRoundHiddenCards = generateCards(150).slice(100);
    this.cardClaims.clear();
    for (const [cardId, playerId] of this.nextRoundClaims.entries()) {
      this.cardClaims.set(cardId, playerId);
    }
    this.nextRoundClaims.clear();
    this.pendingClaims.clear();
    this.managedBotClaimReservations.clear();
    this.pendingPlayers.clear();
    this.pendingNextRoundClaims.clear();
    this.pendingNextRoundPlayers.clear();
    this.entrySplits.clear();
    for (const [playerId, split] of this.nextRoundEntrySplits.entries()) {
      this.entrySplits.set(playerId, split);
    }
    this.nextRoundEntrySplits.clear();
    this.ballDeck = [];
    this.drawnNumbers = [];
    this.drawnSet.clear();
    this.roundPot = null;
    this.selectionEndsAt = null;
    this.nextDrawAt = null;
    this.resetAt = null;
    this.winner = null;
    this.finishReason = null;
    this.systemBotWinPending = false;

    for (const [playerId, player] of this.players.entries()) {
      if (!player.connected) {
        this.players.delete(playerId);
      } else {
        player.cardId = player.nextRoundCardId;
        player.nextRoundCardId = null;
        player.daubed = new Set(['2,2']);
      }
    }

    this.ensureBotPlayer();
    void this.ensureManagedBots({ staggerSelection: true });

    if (this.countParticipatingPlayers() >= this.minPlayers) {
      this.beginSelectionPeriod();
    }

    this.addLog(
      `Round #${this.roundNumber} opened! ${this.cardCount} cards ready. Entry: ${this.entryFee} ETB (min ${this.minPlayers} players).`,
      'system'
    );
    this.emitUpdate('NEW_ROUND');
  }

  ensureBotPlayer() {
    if (!this.botEnabled) {
      const bot = this.players.get(BOT_PLAYER_ID);
      if (bot && bot.cardId !== null) {
        this.cardClaims.delete(bot.cardId);
      }
      this.players.delete(BOT_PLAYER_ID);
      return;
    }

    let bot = this.players.get(BOT_PLAYER_ID);
    if (!bot) {
      bot = {
        id: BOT_PLAYER_ID,
        name: '',
        cardId: null,
        nextRoundCardId: null,
        connected: true,
        daubed: new Set(['2,2']),
        isBot: true
      };
      this.players.set(BOT_PLAYER_ID, bot);
    } else {
      bot.connected = true;
    }

    const prefix = BOT_NAME_PREFIXES[Math.floor(Math.random() * BOT_NAME_PREFIXES.length)];
    bot.name = `${prefix}_${Math.random().toString(36).substring(2, 10)}`;

    if (bot.cardId !== null) {
      this.cardClaims.delete(bot.cardId);
    }

    if (this.db.botBalance < this.entryFee) {
      bot.cardId = null;
      this.players.delete(BOT_PLAYER_ID);
      return;
    }

    const charge = this.db.chargeBotEntryFee(
      this.entryFee,
      this.roundNumber
    );
    if (charge && typeof charge.then === 'function') {
      charge.catch((error) => {
        const bot = this.players.get(BOT_PLAYER_ID);
        if (bot?.cardId !== null) {
          this.cardClaims.delete(bot.cardId);
          bot.cardId = null;
        }
        this.addLog(`Bot entry fee failed: ${error.message}`, 'system');
      });
    } else if (!charge?.ok) {
      bot.cardId = null;
      return;
    }

    const availableCardIds = Array.from(
      { length: this.cardCount },
      (_, index) => index + 1
    ).filter((cardId) => !this.cardClaims.has(cardId));
    const availableCardId = availableCardIds[
      Math.floor(Math.random() * availableCardIds.length)
    ];

    if (availableCardId) {
      bot.cardId = availableCardId;
      this.cardClaims.set(availableCardId, BOT_PLAYER_ID);
    } else {
      bot.cardId = null;
    }
  }

  async syncManagedBots() {
    if (typeof this.db.listManagedBots !== 'function') return;
    this.managedBotSyncGeneration += 1;
    this.managedBots = await this.db.listManagedBots();
    await this.ensureManagedBots();
  }

  async ensureManagedBots({ staggerSelection = false } = {}) {
    if (typeof this.db.listManagedBots !== 'function') return;
    if (this.db.pool === null) return;
    const syncGeneration = ++this.managedBotSyncGeneration;
    const roundSnapshot = this.roundNumber;
    this.managedBots = await this.db.listManagedBots();
    if (
      syncGeneration !== this.managedBotSyncGeneration ||
      roundSnapshot !== this.roundNumber
    ) return;
    const enabledBotIds = new Set(this.managedBots.filter((bot) => bot.enabled).map((bot) => bot.id));

    for (const [playerId, player] of Array.from(this.players.entries())) {
      if (player.isManagedBot) {
        if (player.cardId !== null) this.cardClaims.delete(player.cardId);
        this.players.delete(playerId);
        if (!enabledBotIds.has(playerId)) this.entrySplits.delete(playerId);
      }
    }

    const enabledBots = this.managedBots.filter((bot) => bot.enabled);
    const botsNeededToStartSelection = Math.max(
      0,
      this.minPlayers - this.countParticipatingPlayers()
    );
    const immediateBotIds = new Set(
      enabledBots
        .filter((bot) => bot.type !== 'hidden')
        .slice(0, botsNeededToStartSelection)
        .map((bot) => bot.id)
    );
    const maxSelectionDelayMs = staggerSelection
      ? Math.floor(this.selectionDurationMs * 1.25)
      : 0;
    const isCurrentSelection = () =>
      syncGeneration === this.managedBotSyncGeneration &&
      roundSnapshot === this.roundNumber &&
      (!staggerSelection ||
        this.phase === PHASES.WAITING ||
        this.phase === PHASES.SELECTING);

    const assignBotCard = async (bot) => {
      if (staggerSelection && !immediateBotIds.has(bot.id)) {
        // Start extra bots' random waits when the actual selection window opens.
        // Otherwise time spent waiting for human players would let every bot in.
        while (
          syncGeneration === this.managedBotSyncGeneration &&
          roundSnapshot === this.roundNumber &&
          this.phase === PHASES.WAITING &&
          this.countParticipatingPlayers() >= this.minPlayers
        ) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
      if (maxSelectionDelayMs > 0) {
        const delayMs = immediateBotIds.has(bot.id)
          ? 0
          : Math.floor(Math.random() * (maxSelectionDelayMs + 1));
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
      if (
        staggerSelection &&
        syncGeneration === this.managedBotSyncGeneration &&
        roundSnapshot === this.roundNumber &&
        (this.phase === PHASES.PLAYING || this.phase === PHASES.FINISHED)
      ) {
        // A bot that wakes after selection closed holds a card for the next round.
        // This keeps the current round's bot count dependent on the random delay.
        if (bot.type === 'visible') {
          const availableNextRoundCards = this.nextRoundCards
            .filter((card) =>
              !this.nextRoundClaims.has(card.id) &&
              !this.pendingNextRoundClaims.has(card.id)
            );
          const nextRoundCard = availableNextRoundCards[
            Math.floor(Math.random() * availableNextRoundCards.length)
          ];
          if (nextRoundCard) {
            const player = {
              id: bot.id,
              name: bot.name,
              cardId: null,
              nextRoundCardId: null,
              connected: true,
              daubed: new Set(['2,2']),
              isManagedBot: true,
              managedBotType: bot.type,
              managedBotWinChance: bot.winChance
            };
            this.players.set(bot.id, player);
            this.pendingNextRoundClaims.add(nextRoundCard.id);
            this.pendingNextRoundPlayers.add(bot.id);
            let held = false;
            try {
              const charge = await this.db.chargeManagedBotEntryFee(
                bot.id,
                this.entryFee,
                roundSnapshot + 1
              );
              if (!charge.ok) return;
              const stillCurrent =
                syncGeneration === this.managedBotSyncGeneration &&
                roundSnapshot === this.roundNumber &&
                (this.phase === PHASES.PLAYING || this.phase === PHASES.FINISHED) &&
                !this.nextRoundClaims.has(nextRoundCard.id);
              if (!stillCurrent) {
                await this.db.refundManagedBotEntryFee(
                  bot.id,
                  this.entryFee,
                  roundSnapshot + 1
                );
                return;
              }
              player.nextRoundCardId = nextRoundCard.id;
              this.nextRoundClaims.set(nextRoundCard.id, bot.id);
              this.nextRoundEntrySplits.set(bot.id, {
                managedBot: true,
                type: 'visible'
              });
              held = true;
              this.emitUpdate('MANAGED_BOT_NEXT_ROUND_CARD_HELD');
            } finally {
              if (!held && this.players.get(bot.id) === player) {
                this.players.delete(bot.id);
              }
              this.pendingNextRoundClaims.delete(nextRoundCard.id);
              this.pendingNextRoundPlayers.delete(bot.id);
            }
          }
        }
        return;
      }
      if (!isCurrentSelection()) return;

      const playerId = bot.id;
      const player = {
        id: playerId,
        name: bot.name,
        cardId: null,
        nextRoundCardId: null,
        connected: true,
        daubed: new Set(['2,2']),
        isManagedBot: true,
        managedBotType: bot.type,
        managedBotWinChance: bot.winChance
      };

      const available = bot.type === 'hidden'
        ? Array.from({ length: 50 }, (_, index) => 101 + index)
        : Array.from({ length: this.cardCount }, (_, index) => index + 1);
      const availableCardIds = available.filter(
        (id) => !this.cardClaims.has(id) && !this.pendingClaims.has(id)
      );
      const cardId = availableCardIds[
        Math.floor(Math.random() * availableCardIds.length)
      ];
      if (!cardId) return;

      const reservation = {};
      this.managedBotClaimReservations.set(cardId, reservation);
      this.pendingClaims.add(cardId);
      let chargedThisAttempt = false;
      try {
        if (bot.type === 'visible') {
          const existingSplit = this.entrySplits.get(playerId);
          if (!existingSplit || existingSplit.type !== 'visible') {
            const charge = await this.db.chargeManagedBotEntryFee(playerId, this.entryFee, roundSnapshot);
            if (!charge.ok) {
              this.addLog(`Managed bot ${bot.name} could not pay entry fee: ${charge.reason}`, 'system');
              return;
            }
            chargedThisAttempt = true;
          }
        }

        if (!isCurrentSelection() || this.cardClaims.has(cardId)) {
          if (chargedThisAttempt) {
            await this.db.refundManagedBotEntryFee(playerId, this.entryFee, roundSnapshot);
          }
          return;
        }

        player.cardId = cardId;
        this.players.set(playerId, player);
        this.cardClaims.set(cardId, playerId);
        this.entrySplits.set(playerId, { managedBot: true, type: bot.type });
        if (staggerSelection && bot.type === 'visible') {
          this.emitUpdate('MANAGED_BOT_SELECTED_CARD');
        }
        if (
          staggerSelection &&
          this.phase === PHASES.WAITING &&
          this.countParticipatingPlayers() >= this.minPlayers
        ) {
          this.beginSelectionPeriod();
        }
      } finally {
        if (this.managedBotClaimReservations.get(cardId) === reservation) {
          this.managedBotClaimReservations.delete(cardId);
          this.pendingClaims.delete(cardId);
        }
      }
    };

    if (staggerSelection) {
      await Promise.all(enabledBots.map(assignBotCard));
    } else {
      for (const bot of enabledBots) {
        await assignBotCard(bot);
      }
    }

    if (
      syncGeneration !== this.managedBotSyncGeneration ||
      roundSnapshot !== this.roundNumber
    ) return;

    if (this.phase === PHASES.WAITING && this.countParticipatingPlayers() >= this.minPlayers) {
      this.beginSelectionPeriod();
    } else {
      this.emitUpdate('MANAGED_BOTS_UPDATED');
    }
  }

  registerPlayer({ userId, name }) {
    const dbUser = userId ? this.db.getUserById(userId) : null;
    const id = dbUser ? dbUser.id : userId || crypto.randomUUID();
    const cleanName = dbUser
      ? dbUser.username
      : String(name || '').trim().slice(0, 24) || `Player-${Math.floor(100 + Math.random() * 900)}`;

    if (this.players.has(id)) {
      const existing = this.players.get(id);
      existing.name = cleanName;
      existing.connected = true;
      this.addLog(`${existing.name} connected.`, 'join');
      this.emitUpdate('PLAYER_JOINED');
      return existing;
    }

    const player = {
      id,
      name: cleanName,
      cardId: null,
      nextRoundCardId: null,
      connected: true,
      daubed: new Set(['2,2'])
    };
    this.players.set(id, player);
    this.addLog(`${player.name} joined the lobby.`, 'join');
    this.emitUpdate('PLAYER_JOINED');
    return player;
  }

  async disconnectPlayer(playerId) {
    const player = this.players.get(playerId);
    if (!player) return;

    player.connected = false;

    if (this.phase === PHASES.WAITING || this.phase === PHASES.SELECTING) {
      if (player.cardId !== null) {
        const oldCardId = player.cardId;
        this.cardClaims.delete(oldCardId);
        player.cardId = null;
        const split = this.entrySplits.get(playerId) || null;
        this.entrySplits.delete(playerId);
        await this.db.refundEntryFee(playerId, this.entryFee, this.roundNumber, split);
        this.addLog(`${player.name} left, released Card #${oldCardId} (${this.entryFee} ETB refunded).`, 'leave');
      } else {
        this.addLog(`${player.name} left.`, 'leave');
      }

      this.players.delete(playerId);

      if (this.phase === PHASES.SELECTING && this.countParticipatingPlayers() < this.minPlayers) {
        this.clearTimers();
        this.phase = PHASES.WAITING;
        this.selectionEndsAt = null;
        this.addLog(
          `Fewer than ${this.minPlayers} players with cards. Waiting for at least ${this.minPlayers} players.`,
          'system'
        );
      }
    } else if (player.nextRoundCardId !== null) {
      const oldCardId = player.nextRoundCardId;
      this.nextRoundClaims.delete(oldCardId);
      player.nextRoundCardId = null;
      const split = this.nextRoundEntrySplits.get(playerId) || null;
      this.nextRoundEntrySplits.delete(playerId);
      await this.db.refundEntryFee(playerId, this.entryFee, this.roundNumber + 1, split);
      this.addLog(`${player.name} disconnected, released next-round Card #${oldCardId}.`, 'leave');
    } else {
      this.addLog(`${player.name} disconnected (seat preserved for current round).`, 'leave');
    }

    this.emitUpdate('PLAYER_LEFT');
  }

  deletePlayer(playerId) {
    const player = this.players.get(playerId);
    if (!player) return;

    if (player.cardId !== null) {
      this.cardClaims.delete(player.cardId);
    }
    if (player.nextRoundCardId !== null) {
      this.nextRoundClaims.delete(player.nextRoundCardId);
    }
    this.entrySplits.delete(playerId);
    this.nextRoundEntrySplits.delete(playerId);
    this.pendingClaims.delete(player.cardId);
    this.pendingNextRoundClaims.delete(player.nextRoundCardId);
    this.pendingPlayers.delete(playerId);
    this.pendingNextRoundPlayers.delete(playerId);
    this.players.delete(playerId);
    this.emitUpdate('PLAYER_LEFT');
  }

  async selectCard(playerId, cardId) {
    if (this.phase === PHASES.PLAYING || this.phase === PHASES.FINISHED) {
      return this.selectNextRoundCard(playerId, cardId);
    }
    if (this.phase !== PHASES.WAITING && this.phase !== PHASES.SELECTING) {
      return { ok: false, reason: 'Card selection is closed while a round is active.' };
    }

    const player = this.players.get(playerId);
    if (!player) {
      return { ok: false, reason: 'Player not registered. Please sign in first.' };
    }

    const numericId = Number(cardId);
    if (!Number.isInteger(numericId) || numericId < 1 || numericId > this.cards.length) {
      return { ok: false, reason: 'Invalid card ID.' };
    }

    const currentOwner = this.cardClaims.get(numericId);
    if ((currentOwner && currentOwner !== playerId) || this.pendingClaims.has(numericId)) {
      return { ok: false, reason: `Card #${numericId} is already claimed by another player.` };
    }

    if (this.pendingPlayers.has(playerId)) {
      return { ok: false, reason: 'Please wait for your previous card action to finish.' };
    }

    if (player.cardId === numericId) {
      return { ok: true, cardId: numericId };
    }

    // Charge 10 ETB entry fee only when claiming their first card for this round
    if (player.cardId === null) {
      this.pendingClaims.add(numericId);
      this.pendingPlayers.add(playerId);
      let charge;
      try {
        charge = await this.db.chargeEntryFee(playerId, this.entryFee, this.roundNumber);
      } finally {
        this.pendingClaims.delete(numericId);
        this.pendingPlayers.delete(playerId);
      }

      if (!charge.ok) {
        return { ok: false, reason: charge.reason };
      }

      if (this.phase !== PHASES.WAITING && this.phase !== PHASES.SELECTING) {
        await this.db.refundEntryFee(playerId, this.entryFee, this.roundNumber, {
          bonusUsed: charge.bonusUsed,
          realUsed: charge.realUsed
        });
        return { ok: false, reason: 'Card selection closed while processing entry fee.' };
      }

      this.entrySplits.set(playerId, {
        bonusUsed: charge.bonusUsed ?? 0,
        realUsed: charge.realUsed ?? this.entryFee
      });
    } else {
      // Switching cards in the same round: release previous card without double charging
      this.cardClaims.delete(player.cardId);
    }

    player.cardId = numericId;
    player.daubed = new Set(['2,2']);
    this.cardClaims.set(numericId, playerId);
    this.addLog(`${player.name} selected Card #${numericId} (${this.entryFee} ETB entry).`, 'claim');

    // Start the 1-minute selection period only once at least 2 players have joined with cards
    if (this.phase === PHASES.WAITING && this.countParticipatingPlayers() >= this.minPlayers) {
      this.beginSelectionPeriod();
    } else {
      this.emitUpdate('CARD_CLAIMED');
    }

    return { ok: true, cardId: numericId };
  }

  async selectNextRoundCard(playerId, cardId) {
    const player = this.players.get(playerId);
    if (!player) {
      return { ok: false, reason: 'Player not registered. Please sign in first.' };
    }
    if (this.phase === PHASES.PLAYING && player.cardId !== null) {
      return { ok: false, reason: 'You are already in the current round.' };
    }

    const numericId = Number(cardId);
    if (!Number.isInteger(numericId) || numericId < 1 || numericId > this.nextRoundCards.length) {
      return { ok: false, reason: 'Invalid next-round card ID.' };
    }

    const currentOwner = this.nextRoundClaims.get(numericId);
    if ((currentOwner && currentOwner !== playerId) || this.pendingNextRoundClaims.has(numericId)) {
      return { ok: false, reason: `Card #${numericId} is already held by another player.` };
    }

    if (this.pendingNextRoundPlayers.has(playerId)) {
      return { ok: false, reason: 'Please wait for your previous card action to finish.' };
    }

    if (player.nextRoundCardId === numericId) {
      return { ok: true, cardId: numericId, nextRound: true };
    }

    if (player.nextRoundCardId === null) {
      this.pendingNextRoundClaims.add(numericId);
      this.pendingNextRoundPlayers.add(playerId);
      let charge;
      try {
        charge = await this.db.chargeEntryFee(playerId, this.entryFee, this.roundNumber + 1);
      } finally {
        this.pendingNextRoundClaims.delete(numericId);
        this.pendingNextRoundPlayers.delete(playerId);
      }

      if (!charge.ok) return { ok: false, reason: charge.reason };
      if (this.phase !== PHASES.PLAYING && this.phase !== PHASES.FINISHED) {
        await this.db.refundEntryFee(playerId, this.entryFee, this.roundNumber + 1, charge);
        return { ok: false, reason: 'The next-round card selection closed.' };
      }
      this.nextRoundEntrySplits.set(playerId, {
        bonusUsed: charge.bonusUsed ?? 0,
        realUsed: charge.realUsed ?? this.entryFee
      });
    } else {
      this.nextRoundClaims.delete(player.nextRoundCardId);
    }

    player.nextRoundCardId = numericId;
    this.nextRoundClaims.set(numericId, playerId);
    this.addLog(`${player.name} held Card #${numericId} for the next round.`, 'claim');
    this.emitUpdate('NEXT_ROUND_CARD_HELD');
    return { ok: true, cardId: numericId, nextRound: true };
  }

  async releaseCard(playerId) {
    if (this.phase === PHASES.PLAYING || this.phase === PHASES.FINISHED) {
      return this.releaseNextRoundCard(playerId);
    }
    if (this.phase !== PHASES.WAITING && this.phase !== PHASES.SELECTING) {
      return { ok: false, reason: 'Cannot release card after round has started.' };
    }

    if (this.pendingPlayers.has(playerId)) {
      return { ok: false, reason: 'Please wait for your previous card action to finish.' };
    }

    const player = this.players.get(playerId);
    if (!player || player.cardId === null) {
      return { ok: false, reason: 'No card selected.' };
    }

    const oldCardId = player.cardId;
    this.cardClaims.delete(oldCardId);
    player.cardId = null;
    const split = this.entrySplits.get(playerId) || null;
    this.entrySplits.delete(playerId);
    await this.db.refundEntryFee(playerId, this.entryFee, this.roundNumber, split);
    this.addLog(`${player.name} released Card #${oldCardId} (${this.entryFee} ETB refunded).`, 'claim');

    if (this.phase === PHASES.SELECTING && this.countParticipatingPlayers() < this.minPlayers) {
      this.clearTimers();
      this.phase = PHASES.WAITING;
      this.selectionEndsAt = null;
      this.addLog(
        `Fewer than ${this.minPlayers} players with cards. Selection timer paused.`,
        'system'
      );
    }

    this.emitUpdate('CARD_RELEASED');
    return { ok: true };
  }

  async releaseNextRoundCard(playerId) {
    if (this.pendingNextRoundPlayers.has(playerId)) {
      return { ok: false, reason: 'Please wait for your previous card action to finish.' };
    }

    const player = this.players.get(playerId);
    if (!player || player.nextRoundCardId === null) {
      return { ok: false, reason: 'No next-round card held.' };
    }

    const oldCardId = player.nextRoundCardId;
    this.nextRoundClaims.delete(oldCardId);
    player.nextRoundCardId = null;
    const split = this.nextRoundEntrySplits.get(playerId) || null;
    this.nextRoundEntrySplits.delete(playerId);
    await this.db.refundEntryFee(playerId, this.entryFee, this.roundNumber + 1, split);
    this.addLog(`${player.name} released next-round Card #${oldCardId}.`, 'claim');
    this.emitUpdate('NEXT_ROUND_CARD_RELEASED');
    return { ok: true, nextRound: true };
  }

  beginSelectionPeriod() {
    if (this.phase !== PHASES.WAITING) return false;
    if (this.countParticipatingPlayers() < this.minPlayers) return false;

    this.clearTimers();
    this.phase = PHASES.SELECTING;
    this.selectionEndsAt = Date.now() + this.selectionDurationMs;

    const roundSnapshot = this.roundNumber;
    this.addLog(
      `${this.countParticipatingPlayers()} players ready! ${Math.round(this.selectionDurationMs / 1000)}-second selection started — Round #${roundSnapshot} begins soon.`,
      'system'
    );

    this.selectionTimeout = setTimeout(() => {
      if (this.roundNumber !== roundSnapshot || this.phase !== PHASES.SELECTING) return;
      this.startRoundPlay();
    }, this.selectionDurationMs);

    this.emitUpdate('SELECTION_STARTED');
  }

  startRoundPlay() {
    if (this.countParticipatingPlayers() < this.minPlayers) {
      this.clearTimers();
      this.phase = PHASES.WAITING;
      this.selectionEndsAt = null;
      this.addLog(`Round requires at least ${this.minPlayers} players. Waiting for more players.`, 'system');
      this.emitUpdate('WAITING');
      return;
    }

    this.clearTimers();
    this.phase = PHASES.PLAYING;
    this.selectionEndsAt = null;
    const potPlayerCount = Array.from(this.cardClaims.values()).filter((ownerId) => {
      const player = this.players.get(ownerId);
      return player?.managedBotType !== 'hidden';
    }).length;
    this.roundPot = this.computePot(potPlayerCount);

    const allNumbers = Array.from({ length: 75 }, (_, i) => i + 1);
    this.ballDeck = shuffle(allNumbers);
    this.drawnNumbers = [];
    this.drawnSet.clear();
    this.nextDrawAt = Date.now() + this.drawIntervalMs;

    this.systemBotWinPending = false;
    const bot = this.players.get(BOT_PLAYER_ID);
    if (
      bot?.cardId &&
      Math.random() * 100 < this.botWinChancePercent
    ) {
      const botCard = this.cards[bot.cardId - 1];
      const cardNumbers = new Set(
        botCard.grid.flat().filter((value) => Number.isInteger(value))
      );
      const initialBalls = this.ballDeck
        .filter((number) => !cardNumbers.has(number))
        .slice(0, 4);
      const winningNumbers = botCard.grid[0].filter((value) => Number.isInteger(value));
      const winningSequence = [...initialBalls, ...winningNumbers];
      const winningSequenceSet = new Set(winningSequence);
      this.ballDeck = [
        ...winningSequence,
        ...this.ballDeck.filter((number) => !winningSequenceSet.has(number))
      ];
      this.systemBotWinPending = true;
    }

    const roundSnapshot = this.roundNumber;
    this.addLog(
      `Round #${roundSnapshot} started! ${this.roundPot.playerCount} players • Pot: ${this.roundPot.totalIncome} ETB (Winner: ${this.roundPot.winnerPrize} ETB, House ${Math.round(this.houseFeeRate * 100)}%: ${this.roundPot.houseCut} ETB).`,
      'system'
    );

    this.drawInterval = setInterval(() => {
      if (this.roundNumber !== roundSnapshot || this.phase !== PHASES.PLAYING) {
        this.clearTimers();
        return;
      }
      this.drawNextBall();
    }, this.drawIntervalMs);

    this.emitUpdate('ROUND_STARTED');
  }

  drawNextBall() {
    if (this.phase !== PHASES.PLAYING) return null;

    if (this.ballDeck.length === 0) {
      this.finishWithoutWinner('All 75 numbers have been drawn with no valid Bingo.');
      return null;
    }

    const number = this.ballDeck.shift();
    this.drawnNumbers.push(number);
    this.drawnSet.add(number);
    this.nextDrawAt = this.ballDeck.length > 0 ? Date.now() + this.drawIntervalMs : null;

    const label = formatBall(number);
    this.addLog(`Ball #${this.drawnNumbers.length} drawn: ${label}`, 'ball');
    this.emitUpdate('BALL_DRAWN', { number, label });
    const systemBot = this.players.get(BOT_PLAYER_ID);
    if (this.systemBotWinPending && this.drawnNumbers.length >= 9 && systemBot?.cardId) {
      const botCard = this.cards[systemBot.cardId - 1];
      if (validateBingo(botCard, this.drawnSet).valid) {
        this.systemBotWinPending = false;
        void this.claimBingo(BOT_PLAYER_ID);
      }
    }
    void this.processManagedBotClaims();

    if (this.ballDeck.length === 0) {
      const roundSnapshot = this.roundNumber;
      this.clearTimers();
      this.nextDrawAt = null;
      this.resetTimeout = setTimeout(() => {
        if (this.roundNumber === roundSnapshot && this.phase === PHASES.PLAYING) {
          this.finishWithoutWinner('All 75 numbers drawn without a Bingo claim.');
        }
      }, this.drawIntervalMs);
    }

    return { number, label };
  }

  async processManagedBotClaims() {
    if (this.phase !== PHASES.PLAYING) return;

    for (const player of this.players.values()) {
      if (!player.isManagedBot || player.cardId === null) continue;
      const card = player.cardId <= this.cardCount
        ? this.cards[player.cardId - 1]
        : this.hiddenCards.find((hiddenCard) => hiddenCard.id === player.cardId);
      if (!card) continue;

      const validation = validateBingo(card, this.drawnSet);
      if (validation.valid) {
        await this.claimBingo(player.id);
        if (this.phase !== PHASES.PLAYING) return;
      }
    }
  }

  toggleDaub(playerId, row, col) {
    const player = this.players.get(playerId);
    if (!player || player.cardId === null) return { ok: false };
    const r = Number(row);
    const c = Number(col);
    if (!Number.isInteger(r) || !Number.isInteger(c) || r < 0 || r > 4 || c < 0 || c > 4) {
      return { ok: false };
    }
    if (r === 2 && c === 2) {
      player.daubed.add('2,2');
      return { ok: true, daubed: Array.from(player.daubed) };
    }
    const key = `${r},${c}`;
    if (player.daubed.has(key)) {
      player.daubed.delete(key);
    } else {
      player.daubed.add(key);
    }
    return { ok: true, daubed: Array.from(player.daubed) };
  }

  async claimBingo(playerId) {
    if (this.phase !== PHASES.PLAYING || this.winner) {
      return { ok: false, reason: 'Bingo can only be claimed during an active round.' };
    }

    const player = this.players.get(playerId);
    if (!player) {
      return { ok: false, reason: 'Player not found.' };
    }

    if (player.cardId === null) {
      return { ok: false, reason: 'Spectators cannot claim Bingo without a card.' };
    }

    const card = player.cardId <= this.cardCount
      ? this.cards[player.cardId - 1]
      : this.hiddenCards.find((hiddenCard) => hiddenCard.id === player.cardId);
    const validation = validateBingo(card, this.drawnSet);

    if (!validation.valid) {
      this.addLog(
        `${player.name} (Card #${card.id}) called BINGO — validation failed! Round continues.`,
        'invalid'
      );
      const validDaubs = new Set(['2,2']);
      for (let r = 0; r < 5; r++) {
        for (let c = 0; c < 5; c++) {
          const value = card.grid[r][c];
          if (
            value === 'FREE' ||
            this.drawnSet.has(value)
          ) {
            if (player.daubed.has(`${r},${c}`)) {
              validDaubs.add(`${r},${c}`);
            }
          }
        }
      }
      player.daubed = validDaubs;
      return {
        ok: false,
        reason: 'Validation failed: your card does not yet have a complete row, column, or diagonal of drawn numbers.',
        daubed: Array.from(validDaubs)
      };
    }

    // Valid Bingo! Stop drawing immediately, settle pot (90% winner, 10% house), announce winner
    this.clearTimers();
    this.phase = PHASES.FINISHED;
    this.nextDrawAt = null;
    this.resetAt = Date.now() + this.resetDelayMs;
    this.finishReason = 'BINGO_VALIDATED';

    const pot = this.roundPot || this.computePot(this.countParticipatingPlayers());
    this.winner = {
      playerId: player.id,
      playerName: player.name,
      cardId: card.id,
      winningLine: validation.winningLine,
      winningCells: validation.winningCells,
      card,
      drawnCount: this.drawnNumbers.length,
      totalIncome: pot.totalIncome,
      houseCut: pot.houseCut,
      prize: pot.winnerPrize
    };

    if (player.isManagedBot) {
      await this.db.payoutManagedBot(playerId, pot.winnerPrize, pot.houseCut, this.roundNumber);
    } else if (player.isBot) {
      await this.db.recordBotWinner(pot.winnerPrize, pot.houseCut, this.roundNumber);
    } else {
      await this.db.payoutWinner(player.id, pot.winnerPrize, pot.houseCut, this.roundNumber);
    }
    await this.db.recordRoundResult({
      roundNumber: this.roundNumber,
      winner: this.winner,
      pot,
      drawnCount: this.drawnNumbers.length,
      finishReason: this.finishReason
    });

    this.addLog(
      `BINGO VALIDATED! ${player.name} wins ${pot.winnerPrize} ETB (Card #${card.id}, ${validation.winningLine})! House took ${pot.houseCut} ETB (10%).`,
      'winner'
    );

    const roundSnapshot = this.roundNumber;
    this.resetTimeout = setTimeout(() => {
      if (this.roundNumber === roundSnapshot && this.phase === PHASES.FINISHED) {
        this.startNewRound();
      }
    }, this.resetDelayMs);

    this.emitUpdate('WINNER_ANNOUNCED');
    return { ok: true, winner: this.winner };
  }

  async finishWithoutWinner(reason) {
    this.clearTimers();
    this.phase = PHASES.FINISHED;
    this.nextDrawAt = null;
    this.resetAt = Date.now() + this.resetDelayMs;
    this.winner = null;
    this.finishReason = reason;

    for (const ownerId of this.cardClaims.values()) {
      const player = this.players.get(ownerId);
      if (player?.isManagedBot) {
        if (player.managedBotType === 'visible') {
          await this.db.refundManagedBotEntryFee(ownerId, this.entryFee, this.roundNumber);
        }
        continue;
      }
      const split = this.entrySplits.get(ownerId) || null;
      this.entrySplits.delete(ownerId);
      await this.db.refundEntryFee(ownerId, this.entryFee, this.roundNumber, split);
    }

    await this.db.recordRoundResult({
      roundNumber: this.roundNumber,
      pot: this.roundPot || this.computePot(this.countParticipatingPlayers()),
      drawnCount: this.drawnNumbers.length,
      finishReason: reason
    });

    this.addLog(`${reason} Entry fees refunded.`, 'system');

    const roundSnapshot = this.roundNumber;
    this.resetTimeout = setTimeout(() => {
      if (this.roundNumber === roundSnapshot && this.phase === PHASES.FINISHED) {
        this.startNewRound();
      }
    }, this.resetDelayMs);

    this.emitUpdate('ROUND_ENDED_NO_WINNER');
  }

  getPublicStateForPlayer(playerId = null, { includeCards = true } = {}) {
    const player = playerId ? this.players.get(playerId) : null;
    const dbUser = playerId ? this.db.getUserById(playerId) : null;

    const claims = {};
    for (const [cardId, ownerId] of this.cardClaims.entries()) {
      const owner = this.players.get(ownerId);
      if (owner?.managedBotType === 'hidden') continue;
      claims[cardId] = {
        playerId: ownerId,
        playerName: owner ? owner.name : 'Unknown'
      };
    }

    const nextRoundClaims = {};
    for (const [cardId, ownerId] of this.nextRoundClaims.entries()) {
      const owner = this.players.get(ownerId);
      nextRoundClaims[cardId] = {
        playerId: ownerId,
        playerName: owner ? owner.name : 'Unknown'
      };
    }

    const playersList = Array.from(this.players.values()).filter((p) => p.managedBotType !== 'hidden').map((p) => ({
      id: p.id,
      name: p.name,
      cardId: p.cardId,
      connected: p.connected
    }));

    const latestNumber =
      this.drawnNumbers.length > 0 ? this.drawnNumbers[this.drawnNumbers.length - 1] : null;

    const pot = this.roundPot || this.computePot(this.countParticipatingPlayers());

    let publicWinner = this.winner;
    if (this.winner) {
      const winningPlayer = this.players.get(this.winner.playerId);
      if (winningPlayer?.managedBotType === 'hidden') {
        const visibleBots = Array.from(this.players.values()).filter((p) =>
          p.managedBotType === 'visible' && p.cardId !== null
        );
        const legacyVisibleBot = this.players.get(BOT_PLAYER_ID);
        const candidates = visibleBots.length > 0
          ? visibleBots
          : legacyVisibleBot?.cardId !== null && legacyVisibleBot?.cardId
            ? [legacyVisibleBot]
            : [];

        let coverBot = candidates[0] || null;
        if (candidates.length > 1) {
          const seed = `${this.roundNumber}:${this.winner.playerId}`;
          let hash = 0;
          for (let i = 0; i < seed.length; i++) {
            hash = ((hash * 31) + seed.charCodeAt(i)) >>> 0;
          }
          coverBot = candidates[hash % candidates.length];
        }

        const publicCardId = coverBot?.cardId && coverBot.cardId <= this.cardCount
          ? coverBot.cardId
          : 1;
        publicWinner = {
          ...this.winner,
          playerId: coverBot?.id || 'public-visible-bot',
          playerName: coverBot?.name || 'Visible Bot',
          cardId: publicCardId,
          card: {
            ...(this.winner.card || {}),
            id: publicCardId
          }
        };
      }
    }

    const state = {
      serverTime: Date.now(),
      roundNumber: this.roundNumber,
      phase: this.phase,
      config: {
        appName: this.appName,
        cardCount: this.cardCount,
        minPlayers: this.minPlayers,
        entryFee: this.entryFee,
        houseFeeRate: this.houseFeeRate,
        registerBonus: this.db.registerBonus ?? 0,
        selectionDurationMs: this.selectionDurationMs,
        drawIntervalMs: this.drawIntervalMs,
        resetDelayMs: this.resetDelayMs,
        botEnabled: this.botEnabled,
        botWinChancePercent: this.botWinChancePercent
      },
      pot,
      houseBalance: this.db.houseBalance,
      timers: {
        selectionEndsAt: this.selectionEndsAt,
        nextDrawAt: this.nextDrawAt,
        resetAt: this.resetAt
      },
      claims,
      nextRoundClaims,
      players: playersList,
      drawnNumbers: this.drawnNumbers,
      drawnLabels: this.drawnNumbers.map(formatBall),
      latestBall: latestNumber !== null ? { number: latestNumber, label: formatBall(latestNumber) } : null,
      winner: publicWinner,
      finishReason: this.finishReason,
      activityLog: this.activityLog,
      me: player
        ? {
            id: player.id,
            name: player.name,
            balance: dbUser ? Number(dbUser.balance.toFixed(2)) : 0,
            bonusBalance: dbUser ? Number((dbUser.bonusBalance || 0).toFixed(2)) : 0,
            totalBalance: dbUser
              ? Number(((dbUser.balance || 0) + (dbUser.bonusBalance || 0)).toFixed(2))
              : 0,
            cardId: player.cardId,
            nextRoundCardId: player.nextRoundCardId,
            daubed: Array.from(player.daubed)
          }
        : null
    };

    if (includeCards) {
      state.cards = this.cards.filter((card) => card.id <= this.cardCount);
      if (
        this.phase !== PHASES.PLAYING ||
        player?.cardId === null
      ) {
        state.nextRoundCards = this.nextRoundCards.filter((card) => card.id <= this.cardCount);
      }
    }

    return state;
  }

  emitUpdate(eventType, detail = null) {
    this.emit('stateChange', { eventType, detail });
  }
}

module.exports = { GameManager, PHASES };
