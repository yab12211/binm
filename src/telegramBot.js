const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { validateDeposit } = require('./depositValidator');
const { logExternalRequest } = require('./requestLogger');

const GAME_INSTRUCTIONS = `1 ለመጫወት ወደቦቱ ሲገቡ register የሚለውን በመንካት ስልክ ቁጥሮትን ያጋሩ

2 menu ውስጥ በመግባት deposit fund የሚለውን በመንካት በሚፈልጉት የባንክ አካውንት ገንዘብ ገቢ ያድርጉ

3 menu ውስጥ በመግባት start play የሚለውን በመንካት መወራረድ የሚፈልጉበትን የብር መጠን ይምረጡ።


1 ወደጨዋታው እድገቡ ከሚመጣሎት 100 የመጫወቻ ቁጥሮች መርጠው accept የሚለውን በመንካት የቀጥሉ

2 ጨዋታው ለመጀመር የተሰጠውን ጊዜ ሲያልቅ ቁጥሮች መውጣት ይጀምራል

3 የሚወጡት ቁጥሮች የመረጡት ካርቴላ ላይ መኖሩን እያረጋገጡ ያቅልሙ

4 ያቀለሙት አንድ መስመር ወይንም አራት ጠርዝ ላይ ሲመጣ ቢንጎ በማለት ማሸነፍ የችላሉ
 —አንድ መስመር ማለት
    አንድ ወደጎን ወይንም ወደታች ወይንም ዲያጎናል ሲዘጉ
 — አራት ጠርዝ ልይ ሲመጣሎት

5 እነዚህ ማሸነፊያ ቁጥሮች ሳይመጣሎት bingo እሚለውን ከነኩ ከጨዋታው ይባረራሉ

ማሳሰቢያ

1 የጨዋታ ማስጀመሪያ ሰከንድ (countdown) ሲያልቅ ያሉት ተጫዋች ብዛት ከ2 በታች ከሆነ ያ ጨዋታ አይጀምርም
2 ጨዋታ ከጀመረ በህዋላ ካርቴላ መምረጫ ቦርዱ ይፀዳል
3 እርሶ በዘጉበት ቁጥር ሌላ ተጫዋች ዘግቶ ቀድሞ bingo ካለ አሸናፊነትዋን ያጣሉ

📝ስለሆነም እንዚህን ማሳሰቢያዎች ተመልክተው እንዲጠቀሙበት ካርቴላ ቢንጎ ያሳስባል`;

function verifyTelegramWebAppInitData(initData, botToken) {
  if (!initData || !botToken) return { ok: false, reason: 'Missing initData or bot token.' };
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return { ok: false, reason: 'Missing hash in initData.' };

  params.delete('hash');
  const dataCheckString = Array.from(params.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  if (computedHash.length !== hash.length) {
    return { ok: false, reason: 'Invalid initData signature.' };
  }
  const valid = crypto.timingSafeEqual(Buffer.from(computedHash, 'hex'), Buffer.from(hash, 'hex'));
  if (!valid) {
    return { ok: false, reason: 'Invalid initData signature.' };
  }

  let tgUser = null;
  const userRaw = params.get('user');
  if (userRaw) {
    try {
      tgUser = JSON.parse(userRaw);
    } catch {
      return { ok: false, reason: 'Malformed Telegram user payload.' };
    }
  }
  if (!tgUser || !tgUser.id) {
    return { ok: false, reason: 'Missing Telegram user ID in initData.' };
  }

  return { ok: true, tgUser };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"]/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;'
  })[character]);
}

class TelegramBingoBot {
  constructor(options = {}) {
    this.token = options.token || process.env.TELEGRAM_BOT_TOKEN || '';
    this.fetch = options.fetch || fetch;
    this.validateDeposit = options.validateDeposit || validateDeposit;
    this.appName = String(options.appName || process.env.APP_NAME || 'Bingo 75').trim();
    this.botUsername = String(options.botUsername || process.env.TELEGRAM_BOT_USERNAME || '').replace(/^@/, '');
    this.webAppUrl = options.webAppUrl || process.env.WEBAPP_URL || '';
    this.supportContact = options.supportContact || process.env.SUPPORT_CONTACT || 'Contact @support for help.';
    this.depositInstructions =
      options.depositInstructions ||
      process.env.DEPOSIT_INSTRUCTIONS ||
      'Send funds to our official Telebirr / Bank account, then upload the receipt screenshot.';
    this.db = options.db;
    this.onBalanceUpdated = options.onBalanceUpdated || (() => {});
    this.running = false;
    this.offset = 0;
    this.chatStates = new Map();
    this.pendingReferralCodes = new Map();
  }

  async api(method, body = {}) {
    if (!this.token) return null;
    const url = `https://api.telegram.org/bot${this.token}/${method}`;
    const requestStartedAt = Date.now();
    try {
      const res = await this.fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const json = await res.json();
      logExternalRequest({
        label: `TELEGRAM_API_${method}`,
        url,
        method: 'POST',
        requestBody: body,
        status: res.status,
        durationMs: Date.now() - requestStartedAt,
        response: { ok: json.ok, description: json.description }
      });
      if (!json.ok) {
        throw new Error(`Telegram API ${method} failed: ${json.description || 'Unknown error'}`);
      }
      return json.result;
    } catch (error) {
      logExternalRequest({
        label: `TELEGRAM_API_${method}`,
        url,
        method: 'POST',
        requestBody: body,
        durationMs: Date.now() - requestStartedAt,
        error: error.message
      });
      throw error;
    }
  }

  async downloadTelegramFile(fileId) {
    const file = await this.api('getFile', { file_id: fileId });
    if (!file?.file_path) {
      throw new Error('Telegram did not provide a receipt file path.');
    }

    const url = `https://api.telegram.org/file/bot${this.token}/${encodeURI(file.file_path)}`;
    const requestStartedAt = Date.now();
    let response;
    try {
      response = await this.fetch(url);
    } catch (error) {
      logExternalRequest({
        label: 'TELEGRAM_FILE',
        url,
        requestBody: null,
        durationMs: Date.now() - requestStartedAt,
        error: error.message
      });
      throw error;
    }
    logExternalRequest({
      label: 'TELEGRAM_FILE',
      url,
      requestBody: null,
      status: response.status,
      durationMs: Date.now() - requestStartedAt,
      response: {
        ok: response.ok,
        contentType: response.headers?.get('content-type'),
        contentLength: response.headers?.get('content-length')
      }
    });
    if (!response.ok) {
      throw new Error('Telegram could not provide the receipt image.');
    }

    let image;
    try {
      image = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      logExternalRequest({
        label: 'TELEGRAM_FILE',
        url,
        requestBody: null,
        status: response.status,
        durationMs: Date.now() - requestStartedAt,
        error: error.message
      });
      throw error;
    }
    if (!image.length || image.length > 5 * 1024 * 1024) {
      throw new Error('Receipt screenshot must be a non-empty image no larger than 5 MB.');
    }
    return image;
  }

  async sendMessage(chatId, text, replyMarkup = undefined) {
    const payload = { chat_id: chatId, text, parse_mode: 'HTML' };
    if (replyMarkup) payload.reply_markup = replyMarkup;
    return this.api('sendMessage', payload);
  }

  async sendPhoto(chatId, photo, caption = '') {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('caption', caption);
    form.append('parse_mode', 'HTML');
    form.append('photo', new Blob([photo], { type: 'image/jpeg' }), 'winning-pattern.jpg');

    const url = `https://api.telegram.org/bot${this.token}/sendPhoto`;
    const requestStartedAt = Date.now();
    const photoEntry = form.get('photo');
    const requestBody = {
      chat_id: form.get('chat_id'),
      caption: form.get('caption'),
      parse_mode: form.get('parse_mode'),
      photo: {
        type: photoEntry?.type,
        size: photoEntry?.size
      }
    };
    let response;
    try {
      response = await this.fetch(url, { method: 'POST', body: form });
    } catch (error) {
      logExternalRequest({
        label: 'TELEGRAM_SEND_PHOTO',
        url,
        method: 'POST',
        requestBody,
        durationMs: Date.now() - requestStartedAt,
        error: error.message
      });
      throw error;
    }
    let json;
    try {
      json = await response.json();
    } catch (error) {
      logExternalRequest({
        label: 'TELEGRAM_SEND_PHOTO',
        url,
        method: 'POST',
        requestBody,
        status: response.status,
        durationMs: Date.now() - requestStartedAt,
        error: error.message
      });
      throw error;
    }
    logExternalRequest({
      label: 'TELEGRAM_SEND_PHOTO',
      url,
      method: 'POST',
      requestBody,
      status: response.status,
      durationMs: Date.now() - requestStartedAt,
      response: { ok: json.ok, description: json.description }
    });
    if (!json.ok) {
      throw new Error(`Telegram API sendPhoto failed: ${json.description || 'Unknown error'}`);
    }
    return json.result;
  }

  async sendWinningPattern(chatId) {
    const photo = await fs.promises.readFile(
      path.join(__dirname, '..', 'public', 'winning-pattern.jpg')
    );
    return this.sendPhoto(
      chatId,
      photo,
      '🎯 <b>Winning Pattern</b>\nA complete row, column, diagonal, or four corners wins.'
    );
  }

  async notifyUser(telegramId, text) {
    if (!this.token || !telegramId) return;
    try {
      await this.sendMessage(telegramId, text);
    } catch {
      // Ignore notification delivery errors
    }
  }

  
  async showMainMenu(chatId, telegramId, text) {
    const user = await this.db.getUserByTelegramId(telegramId);
    const rows = [];

    if (!user) {
      rows.push([{ text: '📝 Register' }]);
    } else {
      rows.push([{ text: '🎮 Play Bingo' }, { text: '✈️ Play Aviator' }]);
    }

    rows.push([{ text: '💰 Deposit' }, { text: '💸 Withdraw' }]);
    rows.push([{ text: '📜 Transaction History' }, { text: '👛 Balance' }]);
    rows.push([{ text: '🆘 Support' }]);
    rows.push([{ text: '🎯 Winning Pattern' }, { text: '📖 Instructions' }]);

    if (user) {
      rows.push([{ text: '🤝 Referral' }, { text: '✏️ Change Username' }]);
    }
    await this.sendMessage(chatId, text, {
      keyboard: rows,
      resize_keyboard: true,
      is_persistent: true
    });
    if (user && this.webAppUrl.startsWith('https://')) {
      const crashUrl = new URL(this.webAppUrl);
      const bingoUrl = new URL(this.webAppUrl);
      bingoUrl.pathname = bingoUrl.pathname.replace(/\/index\.html$/i, '').replace(/\/$/, '') + '/bingo/';
      bingoUrl.search = '';
      bingoUrl.hash = '';
      crashUrl.pathname = crashUrl.pathname.replace(/\/index\.html$/i, '').replace(/\/$/, '') + '/crash/';
      crashUrl.search = '';
      crashUrl.hash = '';
      // Inline Web App buttons provide Telegram initData for the existing session flow.
      await this.sendMessage(chatId, 'Open a game', {
        inline_keyboard: [[
          { text: '🏠 Lobby', web_app: { url: this.webAppUrl } }
        ],[
          { text: '🎮 Bingo', web_app: { url: bingoUrl.toString() } },
          { text: '✈️ Aviator', web_app: { url: crashUrl.toString() } }
        ]]
      });
    }
  }


  async start() {
    if (!this.token) return;
    if (!this.botUsername) {
      try {
        const bot = await this.api('getMe');
        this.botUsername = bot?.username || '';
      } catch (err) {
        console.error('Could not read Telegram bot username:', err.message);
      }
    }
    this.running = true;
    this.pollLoop();
  }

  stop() {
    this.running = false;
  }

  async pollLoop() {
    while (this.running) {
      try {
        const updates = await this.api('getUpdates', {
          offset: this.offset,
          timeout: 25,
          allowed_updates: ['message', 'callback_query']
        });
        for (const upd of updates || []) {
          this.offset = upd.update_id + 1;
          if (upd.message) {
            await this.handleMessage(upd.message).catch((err) => {
              console.error('Telegram message error:', err.message);
            });
          }
          if (upd.callback_query) {
            await this.handleCallbackQuery(upd.callback_query).catch((err) => {
              console.error('Telegram callback error:', err.message);
            });
          }
        }
      } catch {
        if (this.running) {
          await new Promise((r) => setTimeout(r, 5000));
        }
      }
    }
  }

  async handleCallbackQuery(query) {
    const chatId = query.message?.chat?.id;
    if (!chatId) return;

    if (query.data === 'SHOW_WINNING_PATTERN') {
      await this.api('answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'Sending the winning pattern...'
      });
      await this.sendWinningPattern(chatId);
      return;
    }

    if (query.data === 'SHOW_INSTRUCTIONS') {
      await this.api('answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'Sending game instructions...'
      });
      await this.sendMessage(chatId, GAME_INSTRUCTIONS);
    }
  }

  async completeDeposit({
    chatId,
    tgId,
    userId,
    amount,
    screenshotRef,
    screenshotFileId,
    transactionNumber,
    jobId
  }) {
    let screenshot = null;
    if (!transactionNumber) {
      screenshot = await this.downloadTelegramFile(screenshotFileId);
    }

    const check = await this.validateDeposit({
      screenshot,
      transactionNumber,
      amount,
      userId
    });
    if (!check || !check.valid) {
      await this.handleDepositValidationFailure({
        chatId,
        tgId,
        jobId,
        reason: check?.reason || 'Invalid receipt',
        transactionNumber,
        userId,
        amount,
        screenshotRef,
        screenshotFileId
      });
      return;
    }

    const dep = await this.db.deposit(userId, check.amount, { screenshotRef });
    if (dep.ok && dep.referralReward?.referrerTelegramId) {
      await this.notifyUser(
        dep.referralReward.referrerTelegramId,
        `🎉 Your referral made their first deposit. ${dep.referralReward.amount.toFixed(2)} ETB has been added to your bonus balance.`
      );
    }

    if (!dep.ok) {
      await this.notifyDepositResult(
        chatId,
        tgId,
        jobId,
        this.depositFailureMessage(`Deposit failed: ${dep.reason}`)
      );
      return;
    }

    this.onBalanceUpdated();
    await this.notifyDepositResult(
      chatId,
      tgId,
      jobId,
      `✅ <b>Deposit Approved!</b>\nAdded: <b>${check.amount.toFixed(2)} ETB</b>\nNew Cash Balance: <b>${dep.balance.toFixed(2)} ETB</b>`
    );
  }

  async handleDepositValidationFailure({
    chatId,
    tgId,
    jobId,
    reason,
    transactionNumber,
    userId,
    amount,
    screenshotRef,
    screenshotFileId
  }) {
    const waitingState = this.chatStates.get(chatId);
    const isWaitingForJob =
      waitingState?.flow === 'DEPOSIT' &&
      waitingState.step === 'WAITING' &&
      waitingState.data.jobId === jobId;

    if (!transactionNumber && isWaitingForJob) {
      this.chatStates.set(chatId, {
        flow: 'DEPOSIT',
        step: 'TX_ID',
        data: {
          userId,
          amount,
          screenshotRef,
          screenshotFileId,
          manualRequired: true
        }
      });
      await this.sendMessage(
        chatId,
        `❌ ${escapeHtml(reason)}\n\nPlease try again by manually entering the <b>Transaction Number</b> from your receipt.`,
        { keyboard: [[{ text: '❌ Cancel' }]], resize_keyboard: true }
      );
      return;
    }

    await this.notifyDepositResult(
      chatId,
      tgId,
      jobId,
      this.depositFailureMessage(escapeHtml(reason))
    );
  }

  async notifyDepositResult(chatId, tgId, jobId, message) {
    const waitingState = this.chatStates.get(chatId);
    if (
      waitingState?.flow === 'DEPOSIT' &&
      waitingState.step === 'WAITING' &&
      waitingState.data.jobId === jobId
    ) {
      this.chatStates.delete(chatId);
      await this.showMainMenu(chatId, tgId, message);
      return;
    }
    await this.sendMessage(chatId, message);
  }

  depositFailureMessage(reason) {
    return `❌ ${reason}\n\nPlease contact support for assistance: ${escapeHtml(this.supportContact)}`;
  }

  async handleMessage(msg) {
    const chatId = msg.chat.id;
    const tgId = String(msg.from.id);
    const text = (msg.text || '').trim();

    const startMatch = text.match(/^\/start(?:@\w+)?(?:\s+([A-Za-z0-9_-]{6,64}))?$/i);
    if (startMatch || text === '❌ Cancel') {
      this.chatStates.delete(chatId);
      const user = await this.db.getUserByTelegramId(tgId);
      if (startMatch?.[1] && !user) this.pendingReferralCodes.set(tgId, startMatch[1]);
      else this.pendingReferralCodes.delete(tgId);
      const welcome = user
        ? `Welcome back, <b>${user.username}</b>!\nCash: <b>${user.balance.toFixed(2)} ETB</b> | Bonus: <b>${user.bonusBalance.toFixed(2)} ETB</b>\nChoose Bingo or Aviator to play.`
        : `Welcome to <b>${escapeHtml(this.appName)}</b>!\nTap <b>📝 Register</b> to share your phone number and get your welcome bonus.`;
      await this.showMainMenu(chatId, tgId, welcome);
      return;
    }

    if (text === '🏠 Main Menu') {
      this.chatStates.delete(chatId);
      await this.showMainMenu(chatId, tgId, 'Choose an option from the main menu below.');
      return;
    }

    if (text === '/referral' || text === '🤝 Referral') {
      const user = await this.db.getUserByTelegramId(tgId);
      if (!user) {
        await this.showMainMenu(chatId, tgId, 'Register first to get your personal referral link.');
        return;
      }
      const info = await this.db.getReferralInfo(user.id);
      const link = this.botUsername
        ? `https://t.me/${this.botUsername}?start=${encodeURIComponent(info.referralCode)}`
        : null;
      const linkText = link
        ? `<a href="${link}">Invite a friend to ${escapeHtml(this.appName)}</a>`
        : `Referral code: <code>${info.referralCode}</code> (bot username is not configured)`;
      await this.showMainMenu(
        chatId,
        tgId,
        `🤝 <b>Refer a friend</b>\n${linkText}\n\nEarn <b>${info.referralBonus.toFixed(2)} ETB</b> in bonus balance when a friend registers through your link and makes their first deposit.\n\nInvited: <b>${info.referralCount}</b> | Rewarded: <b>${info.rewardedCount}</b>\nReferral bonus earned: <b>${info.totalBonusEarned.toFixed(2)} ETB</b>`
      );
      if (link) {
        const shareUrl =
          `https://t.me/share/url?url=${encodeURIComponent(link)}&text=` +
          encodeURIComponent(`Join ${this.appName} using my referral link!`);
        await this.sendMessage(
          chatId,
          'Tap the button below to choose a person or chat to share your referral link with:',
          {
            inline_keyboard: [[{
              text: '📤 Share Referral Link',
              url: shareUrl
            }]]
          }
        );
      }
      return;
    }

    // Registration must come from Telegram contact sharing, not manual text input
    if (msg.contact) {
      if (String(msg.contact.user_id || '') !== tgId) {
        await this.sendMessage(chatId, 'Please share your own phone number using the button.');
        return;
      }
      const res = await this.db.registerFromTelegram({
        telegramId: tgId,
        phoneNumber: msg.contact.phone_number,
        username: msg.from.username || msg.from.first_name,
        referralCode: this.pendingReferralCodes.get(tgId) || null
      });
      this.chatStates.delete(chatId);
      this.pendingReferralCodes.delete(tgId);
      if (!res.ok) {
        await this.showMainMenu(chatId, tgId, `❌ Registration failed: ${res.reason}`);
        return;
      }
      const u = res.user;
      const note = res.alreadyRegistered
        ? `You are already registered as <b>${u.username}</b>!`
        : `✅ Registration complete!\nUsername: <b>${u.username}</b>\nPhone: <b>${u.phoneNumber}</b>\nBonus: <b>${u.bonusBalance.toFixed(2)} ETB</b>`;
      await this.showMainMenu(chatId, tgId, `${note}\n\nChoose Bingo or Aviator to play.`);
      return;
    }

    if (text === '📝 Register') {
      this.chatStates.set(chatId, { flow: 'REGISTER', step: 'CONTACT', data: {} });
      await this.sendMessage(
        chatId,
        'Tap the button below to share your Telegram phone number to register:',
        {
          keyboard: [[{ text: '📱 Share Phone Number', request_contact: true }], [{ text: '❌ Cancel' }]],
          resize_keyboard: true,
          one_time_keyboard: true
        }
      );
      return;
    }

    
    
if (['🎮 Play','🎮 Play Bingo','✈️ Play Aviator'].includes(text)) {
  const user = await this.db.getUserByTelegramId(tgId);

  if (!user) {
    await this.showMainMenu(
      chatId,
      tgId,
      'Please tap 📝 Register first before playing.'
    );
    return;
  }

  if (!this.webAppUrl || !this.webAppUrl.startsWith('https://')) {
    console.error('Invalid WEBAPP_URL:', this.webAppUrl);

    await this.sendMessage(
      chatId,
      'The game is temporarily unavailable. Please contact support.'
    );
    return;
  }

  const isCrash = text === '✈️ Play Aviator';
  const crashUrl = new URL(this.webAppUrl);
  crashUrl.pathname = crashUrl.pathname.replace(/\/index\.html$/i, '').replace(/\/$/, '') + '/crash/';
  crashUrl.search = '';
  crashUrl.hash = '';
  const bingoUrl = new URL(this.webAppUrl);
  bingoUrl.pathname = bingoUrl.pathname.replace(/\/index\.html$/i, '').replace(/\/$/, '') + '/bingo/';
  bingoUrl.search = '';
  bingoUrl.hash = '';
  const launchUrl = isCrash ? crashUrl.toString() : bingoUrl.toString();

  await this.sendMessage(
    chatId,
    `Welcome back to ${escapeHtml(this.appName)}! 🎮\n\nTap below to enter the arena:`,
    {
      inline_keyboard: [
        [
          {
            text: isCrash ? '✈️ Open Aviator' : '🎮 Play Bingo',
            web_app: {
              url: launchUrl
            }
          }
        ]
      ]
    }
  );

  return;
}

    if (text === '🎯 Winning Pattern') {
      await this.sendWinningPattern(chatId);
      return;
    }

    if (text === '📖 Instructions') {
      await this.sendMessage(chatId, GAME_INSTRUCTIONS);
      return;
    }

    if (text === '✏️ Change Username') {
      const user = await this.db.getUserByTelegramId(tgId);
      if (!user) {
        await this.showMainMenu(chatId, tgId, 'Please tap <b>📝 Register</b> first.');
        return;
      }
      this.chatStates.set(chatId, {
        flow: 'CHANGE_USERNAME',
        step: 'USERNAME',
        data: { userId: user.id }
      });
      await this.sendMessage(
        chatId,
        'Enter your new username (2-24 letters, numbers, or underscores):',
        { keyboard: [[{ text: '❌ Cancel' }]], resize_keyboard: true }
      );
      return;
    }


    if (text === '👛 Balance') {
      const user = await this.db.getUserByTelegramId(tgId);
      if (!user) {
        await this.showMainMenu(chatId, tgId, 'Please tap <b>📝 Register</b> first.');
        return;
      }
      await this.showMainMenu(
        chatId,
        tgId,
        `👛 <b>Your Wallet</b>\nWithdrawable Cash: <b>${user.balance.toFixed(2)} ETB</b>\nBonus: <b>${user.bonusBalance.toFixed(2)} ETB</b>`
      );
      return;
    }

    if (text === '🆘 Support') {
      await this.showMainMenu(chatId, tgId, `🆘 <b>Support</b>\n${this.supportContact}`);
      return;
    }

    if (text === '📜 Transaction History') {
      const user = await this.db.getUserByTelegramId(tgId);
      if (!user) {
        await this.showMainMenu(chatId, tgId, 'Please tap <b>📝 Register</b> first.');
        return;
      }
      const txs = await this.db.getUserTransactions(user.id, 10);
      if (!txs.length) {
        await this.showMainMenu(chatId, tgId, '📜 No transactions yet.');
        return;
      }
      const lines = txs.map((t) => {
        const sign = t.amount >= 0 ? '+' : '';
        return `• <b>${t.type}</b> (${t.status}): ${sign}${Number(t.amount).toFixed(2)} ETB`;
      });
      await this.showMainMenu(chatId, tgId, `📜 <b>Recent Transactions</b>\n${lines.join('\n')}`);
      return;
    }

    if (text === '💰 Deposit') {
      const user = await this.db.getUserByTelegramId(tgId);
      if (!user) {
        await this.showMainMenu(chatId, tgId, 'Please tap <b>📝 Register</b> first.');
        return;
      }
      this.chatStates.set(chatId, { flow: 'DEPOSIT', step: 'AMOUNT', data: { userId: user.id } });
      await this.sendMessage(
        chatId,
        `💰 <b>Deposit Funds</b>\n${this.depositInstructions}\n\nEnter the deposit amount in ETB (e.g. 50):`,
        { keyboard: [[{ text: '❌ Cancel' }]], resize_keyboard: true }
      );
      return;
    }

    if (text === '💸 Withdraw') {
      const user = await this.db.getUserByTelegramId(tgId);
      if (!user) {
        await this.showMainMenu(chatId, tgId, 'Please tap <b>📝 Register</b> first.');
        return;
      }
      if (user.balance <= 0) {
        await this.showMainMenu(
          chatId,
          tgId,
          `❌ Your withdrawable cash balance is <b>0.00 ETB</b>.\nBonus balance: <b>${user.bonusBalance.toFixed(2)} ETB</b>`
        );
        return;
      }
      this.chatStates.set(chatId, { flow: 'WITHDRAW', step: 'AMOUNT', data: { userId: user.id } });
      await this.sendMessage(
        chatId,
        `💸 <b>Withdraw Funds</b>\nWithdrawable balance: <b>${user.balance.toFixed(2)} ETB</b>\n\nEnter the amount to withdraw:`,
        { keyboard: [[{ text: '❌ Cancel' }]], resize_keyboard: true }
      );
      return;
    }

    const state = this.chatStates.get(chatId);
    if (!state) {
      await this.showMainMenu(chatId, tgId, 'Please choose an option from the menu below.');
      return;
    }

    if (state.flow === 'CHANGE_USERNAME' && state.step === 'USERNAME') {
      this.chatStates.delete(chatId);
      const result = await this.db.updateUsername(state.data.userId, text);
      if (!result.ok) {
        await this.showMainMenu(chatId, tgId, `❌ ${escapeHtml(result.reason)}`);
        return;
      }
      await this.showMainMenu(
        chatId,
        tgId,
        `✅ <b>Username changed!</b>\nNew username: <b>${escapeHtml(result.user.username)}</b>`
      );
      return;
    }

    if (state.flow === 'DEPOSIT') {
      if (state.step === 'AMOUNT') {
        const amt = Number(text);
        const minDeposit = Number(this.db?.minDeposit ?? 1);
        if (!Number.isFinite(amt) || amt < minDeposit || amt > 100000) {
          await this.sendMessage(
            chatId,
            `Please enter a deposit amount from ${minDeposit.toFixed(2)} to 100,000 ETB.`
          );
          return;
        }
        state.data.amount = amt;
        state.step = 'SCREENSHOT';
        await this.sendMessage(chatId, 'Now please send the <b>receipt screenshot</b> (as a photo):');
        return;
      }

      if (state.step === 'SCREENSHOT') {
        const photo = Array.isArray(msg.photo) && msg.photo.length > 0 ? msg.photo[msg.photo.length - 1] : null;
        if (!photo && !msg.document) {
          await this.sendMessage(chatId, 'Please send a receipt <b>photo/screenshot</b>:');
          return;
        }
        state.data.screenshotFileId = photo ? photo.file_id : msg.document.file_id;
        state.data.screenshotRef = photo ? `tg_photo:${photo.file_id}` : `tg_doc:${msg.document.file_id}`;
        state.step = 'TX_ID';
        await this.sendMessage(
          chatId,
          'Enter the <b>Transaction Number</b> from your receipt for faster, more accurate verification, or tap <b>Skip</b>:',
          { keyboard: [[{ text: 'Skip' }], [{ text: '❌ Cancel' }]], resize_keyboard: true }
        );
        return;
      }

      if (state.step === 'TX_ID') {
        if (state.data.manualRequired && (!text || text.toLowerCase() === 'skip')) {
          await this.sendMessage(
            chatId,
            'Please manually enter the <b>Transaction Number</b> from your receipt.'
          );
          return;
        }
        const transactionNumber = text.toLowerCase() === 'skip' || !text ? null : text.trim();
        const { userId, amount, screenshotRef, screenshotFileId } = state.data;
        const jobId = crypto.randomUUID();
        this.chatStates.set(chatId, {
          flow: 'DEPOSIT',
          step: 'WAITING',
          data: {
            jobId,
            userId,
            amount,
            screenshotRef,
            screenshotFileId
          }
        });

        await this.sendMessage(
          chatId,
          '⏳ This may take up to <b>3 minutes</b> while we verify your deposit. We will send you a notification once validation is complete. You can tap <b>🏠 Main Menu</b> to return.',
          {
            keyboard: [[{ text: '🏠 Main Menu' }]],
            resize_keyboard: true
          }
        );

        void this.completeDeposit({
          chatId,
          tgId,
          userId,
          amount,
          screenshotRef,
          screenshotFileId,
          transactionNumber,
          jobId
        }).catch(async (error) => {
          console.error('Telegram deposit validation error:', error.message);
          await this.handleDepositValidationFailure({
            chatId,
            tgId,
            jobId,
            reason: `Deposit validation failed: ${error.message}`,
            transactionNumber,
            userId,
            amount,
            screenshotRef,
            screenshotFileId
          });
        });
        return;
      }
    }

    if (state.flow === 'WITHDRAW') {
      if (state.step === 'AMOUNT') {
        const amt = Number(text);
        if (!Number.isFinite(amt) || amt <= 0) {
          await this.sendMessage(chatId, 'Please enter a valid withdrawal amount greater than 0:');
          return;
        }
        state.data.amount = amt;
        state.step = 'ACCOUNT_NUMBER';
        await this.sendMessage(chatId, 'Enter your <b>Telebirr phone number</b>:');
        return;
      }

      if (state.step === 'ACCOUNT_NUMBER') {
        if (text.length < 3) {
          await this.sendMessage(chatId, 'Please enter a valid Telebirr phone number:');
          return;
        }
        state.data.accountNumber = text;
        state.step = 'ACCOUNT_NAME';
        await this.sendMessage(chatId, 'Enter the <b>Telebirr account holder name</b>:');
        return;
      }

      if (state.step === 'ACCOUNT_NAME') {
        if (text.length < 2) {
          await this.sendMessage(chatId, 'Please enter the account holder name:');
          return;
        }
        const { userId, amount, accountNumber } = state.data;
        this.chatStates.delete(chatId);

        const res = await this.db.withdraw(userId, amount, {
          accountNumber,
          accountName: text
        });
        if (!res.ok) {
          await this.showMainMenu(chatId, tgId, `❌ Withdrawal failed: ${res.reason}`);
          return;
        }
        this.onBalanceUpdated();
        await this.showMainMenu(
          chatId,
          tgId,
          `⏳ <b>Withdrawal Pending</b>\nAmount: <b>${amount.toFixed(2)} ETB</b>\nTelebirr phone: <b>${accountNumber}</b> (${text})\nStatus: <b>PENDING</b>\nAdmin will review and send your funds shortly.`
        );
      }
    }
  }
}

module.exports = { TelegramBingoBot, verifyTelegramWebAppInitData };
