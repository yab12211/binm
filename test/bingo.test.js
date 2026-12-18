const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { WebSocket } = require('ws');
const { generateCards, validateBingo, formatBall } = require('../src/bingo');
const {
  formatAmharicCall,
  numberToAmharic,
  getUiLanguage,
  setUiLanguage,
  translateUiText
} = require('../public/amharic');
const { InMemoryDB } = require('../src/db');
const { createDatabaseFromEnv, MySQLDB } = require('../src/createDb');
const { GameManager, PHASES } = require('../src/gameManager');
const {
  validateDeposit,
  extractTransactionNumber
} = require('../src/depositValidator');
const { TelegramBingoBot, verifyTelegramWebAppInitData } = require('../src/telegramBot');
const { createBingoServer } = require('../server');

test('generates 100 unique valid 5x5 Bingo cards', () => {
  const cards = generateCards(100);
  assert.equal(cards.length, 100);

  const signatures = new Set();
  const ranges = [
    [1, 15],
    [16, 30],
    [31, 45],
    [46, 60],
    [61, 75]
  ];

  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    assert.equal(card.id, i + 1);
    assert.equal(card.grid.length, 5);
    assert.equal(card.grid[2][2], 'FREE');

    const numsOnCard = new Set();
    for (let r = 0; r < 5; r++) {
      assert.equal(card.grid[r].length, 5);
      for (let c = 0; c < 5; c++) {
        if (r === 2 && c === 2) continue;
        const val = card.grid[r][c];
        assert.equal(typeof val, 'number');
        assert.ok(val >= ranges[c][0] && val <= ranges[c][1], `Col ${c} out of range: ${val}`);
        assert.ok(!numsOnCard.has(val), `Duplicate number ${val} on card ${card.id}`);
        numsOnCard.add(val);
      }
    }

    const sig = card.grid.flat().join(',');
    assert.ok(!signatures.has(sig), 'Duplicate card generated');
    signatures.add(sig);
  }
});

test('validateBingo verifies rows, columns, diagonals, four corners (with FREE), and rejects incomplete lines', () => {
  const [card] = generateCards(1);

  const partialRow = new Set([card.grid[0][0], card.grid[0][1], card.grid[0][2], card.grid[0][3]]);
  assert.equal(validateBingo(card, partialRow).valid, false);

  const fullRow = new Set(card.grid[0]);
  const rowRes = validateBingo(card, fullRow);
  assert.equal(rowRes.valid, true);
  assert.equal(rowRes.winningLine, 'Row 1');
  assert.equal(rowRes.winningCells.length, 5);

  const colN = new Set([card.grid[0][2], card.grid[1][2], card.grid[3][2], card.grid[4][2]]);
  const colRes = validateBingo(card, colN);
  assert.equal(colRes.valid, true);
  assert.equal(colRes.winningLine, 'Column N');

  const antiDiag = new Set([card.grid[0][4], card.grid[1][3], card.grid[3][1], card.grid[4][0]]);
  const diagRes = validateBingo(card, antiDiag);
  assert.equal(diagRes.valid, true);
  assert.equal(diagRes.winningLine, 'Diagonal (TR-BL)');

  const fourCorners = new Set([
    card.grid[0][0],
    card.grid[0][4],
    card.grid[4][0],
    card.grid[4][4]
  ]);
  const cornersRes = validateBingo(card, fourCorners);
  assert.equal(cornersRes.valid, true);
  assert.equal(cornersRes.winningLine, 'Four Corners');
  assert.equal(cornersRes.winningCells.length, 4);

  const incompleteCorners = new Set([
    card.grid[0][0],
    card.grid[0][4],
    card.grid[4][0]
  ]);
  assert.equal(validateBingo(card, incompleteCorners).valid, false);

  const malformed = { grid: [[1], [2], [3], [4], [5]] };
  assert.equal(validateBingo(malformed, new Set([1])).valid, false);

  const rowResult = validateBingo(card, fullRow);
  rowResult.winningCells[0][0] = 99;
  assert.deepEqual(validateBingo(card, fullRow).winningCells[0], [0, 0]);
});

test('InMemoryDB handles registration bonus, login, deposits, and withdrawals', () => {
  const db = new InMemoryDB({ initialBalance: 0, registerBonus: 100 });
  const reg = db.register('Alice', 'secret123');
  assert.equal(reg.ok, true);
  assert.equal(reg.user.balance, 0);
  assert.equal(reg.user.bonusBalance, 100);
  assert.equal(reg.user.totalBalance, 100);
  assert.equal(db.bonusAccountBalance, 99900);

  // Cannot withdraw bonus as cash
  const badWithdraw = db.withdraw(reg.user.id, 10);
  assert.equal(badWithdraw.ok, false);

  // Duplicate username rejected
  assert.equal(db.register('alice', 'otherpass').ok, false);

  // Wrong password rejected
  assert.equal(db.login('Alice', 'wrong').ok, false);

  // Valid login succeeds
  const login = db.login('Alice', 'secret123');
  assert.equal(login.ok, true);

  const renamed = db.updateUsername(reg.user.id, 'Alice_2');
  assert.equal(renamed.ok, true);
  assert.equal(renamed.user.username, 'Alice_2');
  assert.equal(db.login('Alice', 'secret123').ok, false);
  assert.equal(db.login('alice_2', 'secret123').ok, true);
  assert.equal(db.updateUsername(reg.user.id, 'bad name').ok, false);

  // Deposit increases withdrawable balance
  const dep = db.deposit(reg.user.id, 50);
  assert.equal(dep.ok, true);
  assert.equal(dep.balance, 50);
  assert.equal(dep.bonusBalance, 100);

  // Can withdraw from real balance
  const okWithdraw = db.withdraw(reg.user.id, 20);
  assert.equal(okWithdraw.ok, true);
  assert.equal(okWithdraw.balance, 30);
});

test('Referral account funds successful referral rewards', () => {
  const db = new InMemoryDB({
    initialBalance: 0,
    registerBonus: 0,
    referralBonus: 10,
    referralAccountBalance: 100
  });
  const referrer = db.registerFromTelegram({
    telegramId: 'referrer',
    phoneNumber: '+251900000001',
    username: 'Referrer'
  }).user;
  const referred = db.registerFromTelegram({
    telegramId: 'referred',
    phoneNumber: '+251900000002',
    username: 'Referred',
    referralCode: referrer.referralCode
  }).user;

  const deposit = db.deposit(referred.id, 20);
  assert.equal(deposit.ok, true);
  assert.equal(deposit.referralReward.amount, 10);
  assert.equal(db.referralAccountBalance, 90);
  assert.equal(db.getUserById(referrer.id).bonusBalance, 10);

  const secondDeposit = db.deposit(referred.id, 20);
  assert.equal(secondDeposit.referralReward, null);
  assert.equal(db.referralAccountBalance, 90);
});

test('GameManager requires min 2 players, charges 10 ETB, takes 10% house fee, and pays winner 90%', async () => {
  const db = new InMemoryDB({ initialBalance: 100, registerBonus: 0 });
  const u1 = db.register('Alice', 'pass1234').user;
  const u2 = db.register('Bob', 'pass1234').user;

  // Low balance user (< 10 ETB)
  const poorDbUser = db.register('PoorUser', 'pass1234').user;
  db.getUserById(poorDbUser.id).balance = 5;

  const gm = new GameManager({
    db,
    selectionDurationMs: 50,
    drawIntervalMs: 25,
    resetDelayMs: 60
  });

  try {
    assert.equal(gm.cards.length, 100);
    assert.equal(gm.minPlayers, 2);
    assert.equal(gm.entryFee, 10);
    assert.equal(gm.houseFeeRate, 0.10);

    const p1 = gm.registerPlayer({ userId: u1.id, name: u1.username });
    const p2 = gm.registerPlayer({ userId: u2.id, name: u2.username });
    const pPoor = gm.registerPlayer({ userId: poorDbUser.id, name: poorDbUser.username });

    // PoorUser cannot join with < 10 ETB
    const poorClaim = await gm.selectCard(pPoor.id, 3);
    assert.equal(poorClaim.ok, false);

    // 1st player selects card -> 10 ETB deducted, still WAITING because minPlayers = 2
    assert.equal((await gm.selectCard(p1.id, 10)).ok, true);
    assert.equal(db.getUserById(u1.id).balance, 90);
    assert.equal(gm.phase, PHASES.WAITING);

    // Switching card does NOT double-charge
    assert.equal((await gm.selectCard(p1.id, 11)).ok, true);
    assert.equal(db.getUserById(u1.id).balance, 90);

    // Bob cannot steal Alice's card #11
    assert.equal((await gm.selectCard(p2.id, 11)).ok, false);

    // 2nd player selects card -> 10 ETB deducted, starts SELECTING countdown
    assert.equal((await gm.selectCard(p2.id, 25)).ok, true);
    assert.equal(db.getUserById(u2.id).balance, 90);
    assert.equal(gm.phase, PHASES.SELECTING);

    // If Bob releases his card before round starts, he gets 10 ETB refunded and timer pauses back to WAITING
    assert.equal((await gm.releaseCard(p2.id)).ok, true);
    assert.equal(db.getUserById(u2.id).balance, 100);
    assert.equal(gm.phase, PHASES.WAITING);

    // Bob rejoins with card #25 -> SELECTING starts again
    assert.equal((await gm.selectCard(p2.id, 25)).ok, true);
    assert.equal(db.getUserById(u2.id).balance, 90);
    assert.equal(gm.phase, PHASES.SELECTING);

    // Wait for selection to finish -> PLAYING
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(gm.phase, PHASES.PLAYING);
    assert.equal(gm.roundPot.totalIncome, 20);
    assert.equal(gm.roundPot.houseCut, 2);
    assert.equal(gm.roundPot.winnerPrize, 18);

    // False Bingo rejected
    if (gm.drawnNumbers.length < 4) {
      assert.equal((await gm.claimBingo(p1.id)).ok, false);
      assert.equal(gm.phase, PHASES.PLAYING);
    }

    // Wait until Alice's card #11 has a valid Bingo
    await new Promise((resolve) => {
      const check = setInterval(() => {
        if (validateBingo(gm.cards[10], gm.drawnSet).valid) {
          clearInterval(check);
          resolve();
        }
      }, 15);
    });

    const winClaim = await gm.claimBingo(p1.id);
    assert.equal(winClaim.ok, true);
    assert.equal(gm.phase, PHASES.FINISHED);
    assert.equal(gm.winner.prize, 18);
    assert.equal(gm.winner.houseCut, 2);

    // Alice: 100 - 10 + 18 = 108 ETB; Bob: 90 ETB; House: 2 ETB
    assert.equal(db.getUserById(u1.id).balance, 108);
    assert.equal(db.getUserById(u2.id).balance, 90);
    assert.equal(db.houseBalance, 2);
    assert.equal(db.listAdminRounds()[0].roundNumber, 1);
    assert.equal(db.listAdminRounds()[0].result, 'WINNER');

    // Wait for automatic reset to Round #2
    await new Promise((r) => setTimeout(r, 85));
    assert.equal(gm.roundNumber, 2);
    assert.equal(gm.phase, PHASES.WAITING);
  } finally {
    gm.destroy();
  }
});

test('End-to-end HTTP auth + WebSocket multiplayer round with 10 ETB pot and 10% house fee', async () => {
  const srv = createBingoServer({
    port: 0,
    initialBalance: 0,
    botEnabled: false,
    botWinChancePercent: 0,
    registerBonus: 100,
    selectionDurationMs: 60,
    drawIntervalMs: 25,
    resetDelayMs: 500
  });

  const started = await srv.start();
  const { port } = started;
  const baseUrl = `http://127.0.0.1:${port}`;

  // Manual password signup/login endpoints are disabled
  const oldReg = await fetch(`${baseUrl}/api/register`, { method: 'POST' });
  const oldLogin = await fetch(`${baseUrl}/api/login`, { method: 'POST' });
  assert.equal(oldReg.status, 404);
  assert.equal(oldLogin.status, 404);

  const reg1 = await fetch(`${baseUrl}/api/register/telegram`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ telegramId: '10001', phoneNumber: '+251911000001', username: 'PlayerOne' })
  }).then((r) => r.json());

  const reg2 = await fetch(`${baseUrl}/api/register/telegram`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ telegramId: '10002', phoneNumber: '+251911000002', username: 'PlayerTwo' })
  }).then((r) => r.json());

  assert.equal(reg1.ok, true);
  assert.equal(reg2.ok, true);

  const ws1 = new WebSocket(`ws://127.0.0.1:${port}`);
  const ws2 = new WebSocket(`ws://127.0.0.1:${port}`);

  const state1 = { latest: null, actionResults: [] };
  const state2 = { latest: null, actionResults: [] };

  const wire = (ws, store) =>
    new Promise((resolve) => {
      ws.on('open', resolve);
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'STATE') {
          store.latest = msg.state;
        } else if (msg.type === 'ACTION_RESULT') {
          store.actionResults.push(msg);
        }
      });
    });

  try {
    await Promise.all([wire(ws1, state1), wire(ws2, state2)]);

    ws1.send(JSON.stringify({ type: 'JOIN', token: reg1.token }));
    ws2.send(JSON.stringify({ type: 'JOIN', token: reg2.token }));

    await new Promise((r) => setTimeout(r, 30));

    ws1.send(JSON.stringify({ type: 'SELECT_CARD', cardId: 1 }));
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(state1.latest.phase, PHASES.WAITING); // Still 1 player

    ws2.send(JSON.stringify({ type: 'SELECT_CARD', cardId: 2 }));
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(state1.latest.phase, PHASES.PLAYING);
    assert.equal(state2.latest.phase, PHASES.PLAYING);

    // Wait for Card #1 to achieve a valid Bingo
    await new Promise((resolve) => {
      const card1 = srv.game.cards[0];
      const poll = setInterval(() => {
        if (validateBingo(card1, srv.game.drawnSet).valid) {
          clearInterval(poll);
          resolve();
        }
      }, 15);
    });

    ws1.send(JSON.stringify({ type: 'CLAIM_BINGO' }));
    await new Promise((r) => setTimeout(r, 35));

    assert.equal(state1.latest.phase, PHASES.FINISHED);
    assert.equal(state2.latest.winner.playerName, 'PlayerOne');
    assert.equal(state2.latest.winner.prize, 18);
    assert.equal(state2.latest.winner.houseCut, 2);
    // PlayerOne spent 10 from 100 bonus -> 90 bonus, and won 18 real withdrawable ETB!
    assert.equal(state1.latest.me.bonusBalance, 90);
    assert.equal(state1.latest.me.balance, 18);
    assert.equal(state2.latest.me.bonusBalance, 90);
    assert.equal(state2.latest.me.balance, 0);

    // PlayerTwo cannot withdraw their 90 bonus
    const p2Withdraw = await fetch(`${baseUrl}/api/withdraw`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${reg2.token}`
      },
      body: JSON.stringify({ amount: 10, accountNumber: '0911000000', accountName: 'Player Two' })
    });
    assert.equal(p2Withdraw.status, 400);

    // PlayerOne CAN withdraw their 18 ETB winnings (creates PENDING withdrawal)
    const p1Withdraw = await fetch(`${baseUrl}/api/withdraw`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${reg1.token}`
      },
      body: JSON.stringify({ amount: 18, telebirrPhoneNumber: '0911223344', accountName: 'Player One' })
    }).then((r) => r.json());
    assert.equal(p1Withdraw.ok, true);
    assert.equal(p1Withdraw.balance, 0);
    assert.equal(p1Withdraw.bonusBalance, 90);
    assert.equal(p1Withdraw.transaction.status, 'PENDING');
    assert.equal(p1Withdraw.transaction.type, 'WITHDRAW');

    assert.ok(formatBall(state2.latest.drawnNumbers[0]).includes('-'));
  } finally {
    ws1.close();
    ws2.close();
    await srv.stop();
  }
});

test('AmharicBingo translates all balls 1-75 to Amharic and phonetic calls', () => {
  assert.equal(numberToAmharic(1), 'አንድ');
  assert.equal(numberToAmharic(10), 'አስር');
  assert.equal(numberToAmharic(16), 'አስራ ስድስት');
  assert.equal(numberToAmharic(45), 'አርባ አምስት');
  assert.equal(numberToAmharic(75), 'ሰባ አምስት');

  for (let n = 1; n <= 75; n++) {
    const call = formatAmharicCall(n);
    assert.ok(call.amharicText.length > 0);
    assert.ok(call.phoneticText.length > 0);
  }
});

test('UI language can switch between Amharic and English and defaults to Amharic', () => {
  assert.equal(getUiLanguage(), 'am');
  assert.equal(translateUiText('Cash'), 'ገንዘብ');

  setUiLanguage('en');
  assert.equal(getUiLanguage(), 'en');
  assert.equal(translateUiText('Cash'), 'Cash');

  setUiLanguage('am');
  assert.equal(translateUiText('Switch to light mode'), 'ወደ ብርሃን ገጽታ ቀይር');
});

test('deposit validation uses a provided transaction number without OCR and does not return it', async () => {
  const request = {};
  let ocrCalls = 0;
  const result = await validateDeposit({
    screenshot: Buffer.from('unused receipt bytes'),
    transactionNumber: '  TXN123456789  ',
    env: {
      DEPOSIT_ACCOUNT_NAME: 'Merchant Account',
      DEPOSIT_ACCOUNT_NUMBER: '0912345678',
      DEPOSIT_VALIDATION_USERNAME: 'verify-user',
      DEPOSIT_VALIDATION_SECRET: 'verify-secret',
      DEPOSIT_VALIDATION_API_URL: 'https://payments.example/verify'
    },
    ocr: async () => {
      ocrCalls += 1;
      throw new Error('OCR should not run when a transaction number is provided.');
    },
    fetchImpl: async (url, options) => {
      request.url = url;
      request.options = options;
      return { ok: true, json: async () => ({ success: true, amount: '125.50' }) };
    }
  });

  assert.equal(ocrCalls, 0);
  assert.equal(request.url, 'https://payments.example/verify');
  assert.equal(
    request.options.headers.Authorization,
    `Basic ${Buffer.from('verify-user:verify-secret').toString('base64')}`
  );
  assert.deepEqual(JSON.parse(request.options.body), {
    name: 'Merchant Account',
    number: '0912345678',
    transactionNumber: 'TXN123456789'
  });
  assert.deepEqual(result, { valid: true, amount: 125.5 });
  assert.equal(JSON.stringify(result).includes('TXN123456789'), false);
});

test('deposit validation extracts a labeled transaction number and forwards API rejection reason', async () => {
  const screenshot = Buffer.from('receipt image');
  let receivedScreenshot;
  let requestBody;
  const result = await validateDeposit({
    screenshot,
    env: {
      DEPOSIT_ACCOUNT_NAME: 'Merchant Account',
      DEPOSIT_ACCOUNT_NUMBER: '0912345678',
      DEPOSIT_VALIDATION_USERNAME: 'verify-user',
      DEPOSIT_VALIDATION_SECRET: 'verify-secret'
    },
    ocr: async (image) => {
      receivedScreenshot = image;
      return 'Paid successfully\nTransaction Number: TXN-123456789';
    },
    fetchImpl: async (_url, options) => {
      requestBody = JSON.parse(options.body);
      return {
        ok: true,
        json: async () => ({
          success: false,
          reason: 'Transaction number already exists.'
        })
      };
    }
  });

  assert.equal(receivedScreenshot, screenshot);
  assert.equal(requestBody.transactionNumber, 'TXN-123456789');
  assert.deepEqual(result, {
    valid: false,
    reason: 'Transaction number already exists.'
  });
});

test('deposit validation forwards the API message from an HTTP error response', async () => {
  const result = await validateDeposit({
    transactionNumber: 'DL12345678',
    env: {
      DEPOSIT_ACCOUNT_NAME: 'Merchant Account',
      DEPOSIT_ACCOUNT_NUMBER: '0912345678',
      DEPOSIT_VALIDATION_USERNAME: 'verify-user',
      DEPOSIT_VALIDATION_SECRET: 'verify-secret'
    },
    fetchImpl: async () => ({
      ok: false,
      json: async () => ({
        success: false,
        code: 'INVALID_TRANSACTION_NUMBER',
        message: 'Transaction number must start with DL and be exactly 10 characters long.'
      })
    })
  });

  assert.deepEqual(result, {
    valid: false,
    reason: 'Transaction number must start with DL and be exactly 10 characters long.'
  });
});

test('deposit validation asks users to retry with a transaction number on a 504 HTML response', async () => {
  const result = await validateDeposit({
    screenshot: Buffer.from('receipt image'),
    env: {
      DEPOSIT_ACCOUNT_NAME: 'Merchant Account',
      DEPOSIT_ACCOUNT_NUMBER: '0912345678',
      DEPOSIT_VALIDATION_USERNAME: 'verify-user',
      DEPOSIT_VALIDATION_SECRET: 'verify-secret'
    },
    ocr: async () => 'Transaction Number: DLC7G9ATKL',
    fetchImpl: async () => ({
      ok: false,
      status: 504,
      json: async () => {
        throw new SyntaxError("Unexpected token '<', \"<html>\" is not valid JSON");
      }
    })
  });

  assert.deepEqual(result, {
    valid: false,
    reason: 'Deposit validation failed. Please try again and this time provide a transaction number.'
  });
});

test('transaction number extraction requires a transaction label', () => {
  assert.equal(
    extractTransactionNumber('Payment complete\nTransaction ID: TXN987654321'),
    'TXN987654321'
  );
  assert.equal(
    extractTransactionNumber('Transaction Number\nTXN123456789'),
    'TXN123456789'
  );
  assert.equal(
    extractTransactionNumber('Transaction Number\n2026-12-17'),
    null
  );
  assert.equal(extractTransactionNumber('Account Number: 0912345678'), null);
});

test('deposit validation rejects missing or invalid API-returned amounts', async () => {
  for (const amount of [undefined, 0, -1, 100001, 'not-an-amount', true]) {
    const result = await validateDeposit({
      transactionNumber: 'TXN123456789',
      env: {
        DEPOSIT_ACCOUNT_NAME: 'Merchant Account',
        DEPOSIT_ACCOUNT_NUMBER: '0912345678',
        DEPOSIT_VALIDATION_USERNAME: 'verify-user',
        DEPOSIT_VALIDATION_SECRET: 'verify-secret'
      },
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({ success: true, amount })
      })
    });
    assert.equal(result.valid, false, `Expected amount ${String(amount)} to be rejected`);
    assert.match(result.reason, /invalid amount/i);
  }
});

test('Telegram deposits pass a typed transaction number to validation without downloading or persisting it', async () => {
  const validationCalls = [];
  const depositCalls = [];
  let balanceUpdates = 0;
  const db = {
    getUserByTelegramId: async () => ({ username: 'Alice' }),
    deposit: async (userId, amount, meta) => {
      depositCalls.push({ userId, amount, meta });
      return { ok: true, balance: amount, referralReward: null };
    }
  };
  const bot = new TelegramBingoBot({
    token: 'test-token',
    db,
    validateDeposit: async (deposit) => {
      validationCalls.push(deposit);
      return { valid: true, amount: 35 };
    },
    onBalanceUpdated: () => { balanceUpdates += 1; }
  });
  bot.downloadTelegramFile = async () => {
    throw new Error('A typed transaction number must skip OCR.');
  };
  const messages = [];
  bot.sendMessage = async (_chatId, text, replyMarkup) => {
    messages.push({ text, replyMarkup });
  };
  bot.chatStates.set(123, {
    flow: 'DEPOSIT',
    step: 'TX_ID',
    data: {
      userId: 'user-id',
      amount: 40,
      screenshotRef: 'tg_photo:receipt-file-id',
      screenshotFileId: 'receipt-file-id'
    }
  });

  await bot.handleMessage({
    chat: { id: 123 },
    from: { id: 456 },
    text: 'TXN123456789'
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(validationCalls[0].transactionNumber, 'TXN123456789');
  assert.equal(validationCalls[0].screenshot, null);
  assert.match(messages[0].text, /take up to .*3 minutes/i);
  assert.match(messages[0].text, /send you a notification once validation is complete/i);
  assert.deepEqual(messages[0].replyMarkup.keyboard, [[{ text: '🏠 Main Menu' }]]);
  assert.deepEqual(depositCalls[0], {
    userId: 'user-id',
    amount: 35,
    meta: { screenshotRef: 'tg_photo:receipt-file-id' }
  });
  assert.equal(balanceUpdates, 1);
});

test('Telegram deposit rejects amounts below the configured minimum', async () => {
  const bot = new TelegramBingoBot({
    token: 'test-token',
    db: { minDeposit: 20 },
    validateDeposit: async () => ({ valid: true, amount: 20 })
  });
  const messages = [];
  bot.sendMessage = async (_chatId, text) => { messages.push(text); };
  bot.chatStates.set(123, {
    flow: 'DEPOSIT',
    step: 'AMOUNT',
    data: { userId: 'user-id' }
  });

  await bot.handleMessage({
    chat: { id: 123 },
    from: { id: 456 },
    text: '19.99'
  });

  assert.match(messages[0], /20\.00 to 100,000 ETB/i);
  assert.equal(bot.chatStates.get(123).step, 'AMOUNT');
  assert.equal(bot.chatStates.get(123).data.amount, undefined);
});

test('Telegram deposit validation failure retries with a manually entered transaction number before support', async () => {
  const validationCalls = [];
  const bot = new TelegramBingoBot({
    token: 'test-token',
    db: {},
    supportContact: '@test-support',
    validateDeposit: async (deposit) => {
      validationCalls.push(deposit);
      if (validationCalls.length === 1) {
        throw new Error('Receipt OCR unavailable');
      }
      return { valid: false, reason: 'Transaction number not found' };
    }
  });
  bot.downloadTelegramFile = async () => Buffer.from('receipt');
  const messages = [];
  bot.sendMessage = async (_chatId, text, replyMarkup) => {
    messages.push({ text, replyMarkup });
  };
  const menuMessages = [];
  bot.showMainMenu = async (_chatId, _tgId, text) => {
    menuMessages.push(text);
  };
  bot.chatStates.set(123, {
    flow: 'DEPOSIT',
    step: 'TX_ID',
    data: {
      userId: 'user-id',
      amount: 40,
      screenshotRef: 'tg_photo:receipt-file-id',
      screenshotFileId: 'receipt-file-id'
    }
  });

  await bot.handleMessage({
    chat: { id: 123 },
    from: { id: 456 },
    text: 'Skip'
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(bot.chatStates.get(123).step, 'TX_ID');
  assert.equal(bot.chatStates.get(123).data.manualRequired, true);
  assert.match(messages[1].text, /manually entering the .*Transaction Number/i);
  assert.deepEqual(messages[1].replyMarkup.keyboard, [[{ text: '❌ Cancel' }]]);

  await bot.handleMessage({
    chat: { id: 123 },
    from: { id: 456 },
    text: 'TXN123456789'
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(validationCalls.length, 2);
  assert.equal(validationCalls[1].transactionNumber, 'TXN123456789');
  assert.equal(validationCalls[1].screenshot, null);
  assert.match(menuMessages[0], /Please contact support/i);
  assert.match(menuMessages[0], /@test-support/i);
});

test('Telegram Main Menu remains responsive while deposit validation is pending', async () => {
  let resolveValidation;
  const depositCalls = [];
  const menuMessages = [];
  const directMessages = [];
  const bot = new TelegramBingoBot({
    token: 'test-token',
    db: {
      getUserByTelegramId: async () => ({ username: 'Alice' }),
      deposit: async (userId, amount, meta) => {
        depositCalls.push({ userId, amount, meta });
        return { ok: true, balance: amount, referralReward: null };
      }
    },
    validateDeposit: () => new Promise((resolve) => {
      resolveValidation = resolve;
    })
  });
  bot.sendMessage = async (_chatId, message) => {
    directMessages.push(message);
  };
  bot.showMainMenu = async (_chatId, _telegramId, message) => {
    menuMessages.push(message);
  };
  bot.chatStates.set(123, {
    flow: 'DEPOSIT',
    step: 'TX_ID',
    data: {
      userId: 'user-id',
      amount: 40,
      screenshotRef: 'tg_photo:receipt-file-id',
      screenshotFileId: 'receipt-file-id'
    }
  });

  await bot.handleMessage({
    chat: { id: 123 },
    from: { id: 456 },
    text: 'TXN123456789'
  });

  await bot.handleMessage({
    chat: { id: 123 },
    from: { id: 456 },
    text: '🏠 Main Menu'
  });

  assert.equal(bot.chatStates.has(123), false);
  assert.deepEqual(menuMessages, ['Choose an option from the main menu below.']);

  resolveValidation({ valid: true, amount: 35 });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(depositCalls.length, 1);
  assert.deepEqual(menuMessages, ['Choose an option from the main menu below.']);
  assert.equal(directMessages.length, 2);
  assert.match(directMessages[1], /Deposit Approved!/i);
});

test('Telegram deposit prompts explain transaction-number verification benefits', async () => {
  const bot = new TelegramBingoBot({
    token: 'test-token',
    db: {},
    validateDeposit: async () => ({ valid: true, amount: 10 })
  });
  const messages = [];
  bot.sendMessage = async (_chatId, text) => { messages.push(text); };
  bot.chatStates.set(123, {
    flow: 'DEPOSIT',
    step: 'SCREENSHOT',
    data: { userId: 'user-id', amount: 10 }
  });

  await bot.handleMessage({
    chat: { id: 123 },
    from: { id: 456 },
    photo: [{ file_id: 'receipt-file-id' }]
  });

  assert.match(messages[0], /faster, more accurate verification/i);
});

test('Telegram referral response includes a share button for choosing a recipient', async () => {
  const bot = new TelegramBingoBot({
    token: 'test-token',
    botUsername: 'royal_bingo_bot',
    db: {
      getUserByTelegramId: async () => ({ id: 'user-id' }),
      getReferralInfo: async () => ({
        referralCode: 'REF123',
        referralBonus: 10,
        referralCount: 2,
        rewardedCount: 1,
        totalBonusEarned: 10
      })
    }
  });
  const sentMessages = [];
  bot.showMainMenu = async () => {};
  bot.sendMessage = async (_chatId, text, replyMarkup) => {
    sentMessages.push({ text, replyMarkup });
  };

  await bot.handleMessage({
    chat: { id: 123 },
    from: { id: 456 },
    text: '🤝 Referral'
  });

  const shareButton = sentMessages[0].replyMarkup.inline_keyboard[0][0];
  assert.equal(shareButton.text, '📤 Share Referral Link');
  assert.match(shareButton.url, /^https:\/\/t\.me\/share\/url\?/);
  assert.match(decodeURIComponent(shareButton.url), /https:\/\/t\.me\/royal_bingo_bot\?start=REF123/);
});

test('Telegram main menu places referral, pattern, and instruction buttons', async () => {
  const bot = new TelegramBingoBot({
    token: 'test-token',
    db: {
      getUserByTelegramId: async () => ({ id: 'user-id' })
    }
  });
  let keyboard;
  bot.sendMessage = async (_chatId, _text, replyMarkup) => {
    keyboard = replyMarkup.keyboard;
  };

  await bot.showMainMenu(123, '456', 'Main menu');

  assert.ok(keyboard.flat().some((button) => button.text === '🤝 Referral'));
  assert.ok(keyboard.flat().some((button) => button.text === '🎯 Winning Pattern'));
  assert.ok(keyboard.flat().some((button) => button.text === '📖 Instructions'));
});

test('Telegram main-menu pattern and instruction buttons respond', async () => {
  const bot = new TelegramBingoBot({
    token: 'test-token',
    db: {
      getUserByTelegramId: async () => ({ id: 'user-id' })
    }
  });

  test('Telegram main menu allows changing the username', async () => {
    const bot = new TelegramBingoBot({
      token: 'test-token',
      db: {
        getUserByTelegramId: async () => ({ id: 'user-id', username: 'OldName' }),
        updateUsername: async (userId, username) => ({
          ok: true,
          user: { id: userId, username }
        })
      }
    });
    const sentMessages = [];
    bot.sendMessage = async (_chatId, text) => { sentMessages.push(text); };
    bot.showMainMenu = async (_chatId, _tgId, text) => { sentMessages.push(text); };

    await bot.handleMessage({
      chat: { id: 123 },
      from: { id: 456 },
      text: '✏️ Change Username'
    });
    await bot.handleMessage({
      chat: { id: 123 },
      from: { id: 456 },
      text: 'NewName'
    });

    assert.match(sentMessages[0], /new username/i);
    assert.match(sentMessages[1], /Username changed!/i);
    assert.match(sentMessages[1], /NewName/);
  });
  let patternChatId = null;
  const sentMessages = [];
  bot.sendWinningPattern = async (chatId) => { patternChatId = chatId; };
  bot.sendMessage = async (_chatId, text) => { sentMessages.push(text); };

  await bot.handleMessage({
    chat: { id: 123 },
    from: { id: 456 },
    text: '🎯 Winning Pattern'
  });
  await bot.handleMessage({
    chat: { id: 123 },
    from: { id: 456 },
    text: '📖 Instructions'
  });

  assert.equal(patternChatId, 123);
  assert.match(sentMessages[0], /^1 ለመጫወት/);
});

test('Telegram pattern button sends the winning-pattern image', async () => {
  const bot = new TelegramBingoBot({ token: 'test-token', db: {} });
  const apiCalls = [];
  const sentPhotos = [];
  bot.api = async (method, body) => {
    apiCalls.push({ method, body });
  };
  bot.sendWinningPattern = async (chatId) => {
    sentPhotos.push(chatId);
  };

  await bot.handleCallbackQuery({
    id: 'callback-id',
    data: 'SHOW_WINNING_PATTERN',
    message: { chat: { id: 123 } }
  });

  assert.deepEqual(apiCalls[0], {
    method: 'answerCallbackQuery',
    body: {
      callback_query_id: 'callback-id',
      text: 'Sending the winning pattern...'
    }
  });
  assert.deepEqual(sentPhotos, [123]);
});

test('Telegram winning-pattern image uploads the provided JPG file', async () => {
  let uploadedPhoto;
  const bot = new TelegramBingoBot({
    token: 'test-token',
    db: {},
    fetch: async (_url, options) => {
      uploadedPhoto = options.body.get('photo');
      return {
        json: async () => ({ ok: true, result: { message_id: 1 } })
      };
    }
  });

  await bot.sendWinningPattern(123);

  assert.ok(uploadedPhoto instanceof Blob);
  assert.equal(uploadedPhoto.type, 'image/jpeg');
  assert.ok(uploadedPhoto.size > 10000);
});

test('Telegram instruction button sends the full Amharic game instructions', async () => {
  const bot = new TelegramBingoBot({ token: 'test-token', db: {} });
  const apiCalls = [];
  const sentMessages = [];
  bot.api = async (method, body) => {
    apiCalls.push({ method, body });
  };
  bot.sendMessage = async (_chatId, text) => {
    sentMessages.push(text);
  };

  await bot.handleCallbackQuery({
    id: 'instruction-callback',
    data: 'SHOW_INSTRUCTIONS',
    message: { chat: { id: 123 } }
  });

  assert.equal(apiCalls[0].body.text, 'Sending game instructions...');
  assert.match(sentMessages[0], /^1 ለመጫወት/);
  assert.match(sentMessages[0], /ማሳሰቢያ/);
  assert.match(sentMessages[0], /📝ስለሆነም/);
});

test('Telegram deposit skip returns the API error reason and asks for a manual transaction number', async () => {
  const bot = new TelegramBingoBot({
    token: 'test-token',
    db: {},
    validateDeposit: async () => ({ valid: false, reason: 'Receipt could not be verified.' })
  });
  const messages = [];
  bot.sendMessage = async (_chatId, text) => { messages.push(text); };
  bot.showMainMenu = async (_chatId, _telegramId, message) => { messages.push(message); };
  bot.downloadTelegramFile = async () => Buffer.from('receipt image');
  bot.chatStates.set(123, {
    flow: 'DEPOSIT',
    step: 'TX_ID',
    data: {
      userId: 'user-id',
      amount: 10,
      screenshotRef: 'tg_photo:receipt-file-id',
      screenshotFileId: 'receipt-file-id'
    }
  });

  await bot.handleMessage({
    chat: { id: 123 },
    from: { id: 456 },
    text: 'Skip'
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.match(messages[0], /take up to .*3 minutes/i);
  assert.match(messages[0], /send you a notification once validation is complete/i);
  assert.match(messages[1], /Receipt could not be verified\./i);
  assert.doesNotMatch(messages[1], /Deposit validation failed/i);
  assert.match(messages[1], /manually entering the .*Transaction Number/i);
  assert.doesNotMatch(messages[1], /contact support for assistance/i);
  assert.equal(bot.chatStates.get(123).step, 'TX_ID');
  assert.equal(bot.chatStates.get(123).data.manualRequired, true);
});

test('createDatabaseFromEnv selects InMemoryDB by default and MySQLDB when configured', () => {
  const memDb = createDatabaseFromEnv({ driver: 'memory' });
  assert.ok(memDb instanceof InMemoryDB);

  const mysqlDb = createDatabaseFromEnv({
    driver: 'mysql',
    host: '127.0.0.1'
  });
  assert.ok(mysqlDb instanceof MySQLDB);
});

test('Insufficient funds cannot select a card and releaseCard never inflates balance', async () => {
  const db = new InMemoryDB({ initialBalance: 0, registerBonus: 5 });
  const u = db.register('LowFunds', 'pass1234').user;
  const gm = new GameManager({ db, entryFee: 10 });

  try {
    const p = gm.registerPlayer({ userId: u.id, name: u.username });
    const sel = await gm.selectCard(p.id, 1);
    assert.equal(sel.ok, false);
    assert.equal(p.cardId, null);
    assert.equal(gm.cardClaims.size, 0);

    const rel = await gm.releaseCard(p.id);
    assert.equal(rel.ok, false);
    assert.equal(db.getUserById(u.id).balance, 0);
    assert.equal(db.getUserById(u.id).bonusBalance, 5);
  } finally {
    gm.destroy();
  }
});

test('Telegram registration, validated screenshot deposit, pending withdrawal, and admin approval/rejection', async () => {
  const botToken = '123456:TEST_BOT_TOKEN';
  const adminSecret = 'super-secret-admin';
  const validatedDeposits = [];
  const srv = createBingoServer({
    port: 0,
    initialBalance: 0,
    botEnabled: false,
    botWinChancePercent: 0,
    registerBonus: 100,
    telegramBotToken: botToken,
    adminSecret,
    depositValidator: async (deposit) => {
      validatedDeposits.push(deposit);
      return { valid: true, amount: 250 };
    },
    startTelegramBot: false
  });

  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Telegram contact registration
    const tgReg = await fetch(`${baseUrl}/api/register/telegram`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        telegramId: '987654321',
        phoneNumber: '+251911223344',
        username: 'Abebe'
      })
    }).then((r) => r.json());

    assert.equal(tgReg.ok, true);
    assert.equal(tgReg.user.phoneNumber, '+251911223344');
    assert.equal(tgReg.user.bonusBalance, 100);
    assert.equal(tgReg.user.balance, 0);

    // 2. Verify Telegram WebApp initData HMAC authentication
    const userJson = JSON.stringify({ id: 987654321, first_name: 'Abebe' });
    const params = new URLSearchParams({ auth_date: '1700000000', user: userJson });
    const dataCheckString = Array.from(params.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
    const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
    params.set('hash', hash);

    const verified = verifyTelegramWebAppInitData(params.toString(), botToken);
    assert.equal(verified.ok, true);

    const webAppAuth = await fetch(`${baseUrl}/api/auth/telegram-webapp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData: params.toString() })
    }).then((r) => r.json());
    assert.equal(webAppAuth.ok, true);
    assert.equal(webAppAuth.user.id, tgReg.user.id);

    // 3. Deposit with a screenshot and a manually entered transaction number.
    const form = new FormData();
    form.append('amount', '100');
    form.append('transactionNumber', 'TXN123456789');
    form.append('screenshot', new Blob(['fake-png-bytes'], { type: 'image/png' }), 'receipt.png');

    const depRes = await fetch(`${baseUrl}/api/deposit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${webAppAuth.token}` },
      body: form
    }).then((r) => r.json());

    assert.equal(depRes.ok, true);
    assert.equal(depRes.balance, 250);
    assert.equal(depRes.transaction.amount, 250);
    assert.equal(depRes.transaction.type, 'DEPOSIT');
    assert.equal(depRes.transaction.transactionId, null);
    assert.equal(validatedDeposits[0].transactionNumber, 'TXN123456789');
    assert.ok(Buffer.isBuffer(validatedDeposits[0].screenshot));

    // 4. Withdraw 100 ETB -> PENDING, deducts balance immediately
    const w1 = await fetch(`${baseUrl}/api/withdraw`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${webAppAuth.token}`
      },
      body: JSON.stringify({ amount: 100, accountNumber: '1000123456', accountName: 'Abebe Bikila' })
    }).then((r) => r.json());

    assert.equal(w1.ok, true);
    assert.equal(w1.balance, 150);
    assert.equal(w1.transaction.status, 'PENDING');
    assert.equal(w1.transaction.accountNumber, '1000123456');

    // 5. Admin lists pending withdrawals and approves
    const listRes = await fetch(`${baseUrl}/api/admin/withdrawals?status=PENDING`, {
      headers: { 'x-admin-secret': adminSecret }
    }).then((r) => r.json());
    assert.equal(listRes.ok, true);
    assert.equal(listRes.withdrawals.length, 1);
    assert.equal(listRes.withdrawals[0].id, w1.transaction.id);

    const approveRes = await fetch(`${baseUrl}/api/admin/withdrawals/${w1.transaction.id}/approve`, {
      method: 'POST',
      headers: { 'x-admin-secret': adminSecret }
    }).then((r) => r.json());
    assert.equal(approveRes.ok, true);
    assert.equal(approveRes.transaction.status, 'APPROVED');

    // 6. Second withdrawal rejected -> refunds 50 ETB back to balance
    const w2 = await fetch(`${baseUrl}/api/withdraw`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${webAppAuth.token}`
      },
      body: JSON.stringify({ amount: 50, accountNumber: '1000123456', accountName: 'Abebe Bikila' })
    }).then((r) => r.json());
    assert.equal(w2.balance, 100);

    const rejectRes = await fetch(`${baseUrl}/api/admin/withdrawals/${w2.transaction.id}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-secret': adminSecret },
      body: JSON.stringify({ reason: 'Invalid account' })
    }).then((r) => r.json());
    assert.equal(rejectRes.ok, true);
    assert.equal(rejectRes.transaction.status, 'REJECTED');

    const meRes = await fetch(`${baseUrl}/api/me`, {
      headers: { Authorization: `Bearer ${webAppAuth.token}` }
    }).then((r) => r.json());
    assert.equal(meRes.user.balance, 150);
  } finally {
    await srv.stop();
  }
});

test('Admin accounts enforce read-only and read-write roles for user management', async () => {
  const srv = createBingoServer({
    port: 0,
    initialBalance: 50,
    accountModificationPassword: 'account-secret',
    botEnabled: false,
    botWinChancePercent: 0,
    registerBonus: 30,
    adminUsers: [
      { username: 'viewer', password: 'viewer-password', role: 'read-only' },
      { username: 'operator', password: 'operator-password', role: 'read-write' }
    ]
  });
  const started = await srv.start();
  const { port } = started;
  const baseUrl = `http://127.0.0.1:${port}`;
  const registration = srv.db.registerFromTelegram({
    telegramId: 'admin-test-1',
    phoneNumber: '+251900000001',
    username: 'ReadUser'
  });

  const login = async (username, password) =>
    fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });

  try {
    const adminPage = await fetch(`${baseUrl}/admin`);
    assert.equal(adminPage.status, 200);
    assert.match(await adminPage.text(), /Admin sign in/);
    assert.equal((await fetch(`${baseUrl}/api/admin/stats`)).status, 401);
    assert.equal((await login('operator', 'wrong-password')).status, 401);

    const viewerLogin = await login('viewer', 'viewer-password').then((r) => r.json());
    const writerLogin = await login('operator', 'operator-password').then((r) => r.json());
    assert.equal(viewerLogin.admin.role, 'read-only');
    assert.equal(writerLogin.admin.role, 'read-write');

    const viewerHeaders = { Authorization: `Bearer ${viewerLogin.token}`, 'Content-Type': 'application/json' };
    const writerHeaders = { Authorization: `Bearer ${writerLogin.token}`, 'Content-Type': 'application/json' };
    const settings = await fetch(`${baseUrl}/api/admin/settings`, {
      headers: viewerHeaders
    }).then((r) => r.json());
    assert.equal(settings.settings.minDeposit, 1);
    assert.equal(settings.settings.minWithdraw, 1);
    assert.equal(JSON.stringify(settings).includes('DEPOSIT_VALIDATION_SECRET'), false);
    const adminStats = await fetch(`${baseUrl}/api/admin/stats`, {
      headers: viewerHeaders
    }).then((r) => r.json());
    assert.equal(adminStats.stats.botBalance, 100000);

    const analytics = await fetch(`${baseUrl}/api/admin/analytics`, {
      headers: viewerHeaders
    }).then((r) => r.json());
    assert.equal(analytics.analytics.netProfit, -30);
    assert.equal(analytics.analytics.accounts.house.balance, 0);

    const forbiddenNumbers = await fetch(`${baseUrl}/api/admin/accounts/numbers`, {
      method: 'POST',
      headers: viewerHeaders,
      body: JSON.stringify({ house: '100001', bonus: '100001' })
    });
    assert.equal(forbiddenNumbers.status, 403);

    const wrongNumberPassword = await fetch(`${baseUrl}/api/admin/accounts/numbers`, {
      method: 'POST',
      headers: writerHeaders,
      body: JSON.stringify({
        house: '100001',
        specialPassword: 'wrong'
      })
    });
    assert.equal(wrongNumberPassword.status, 401);

    const numbers = await fetch(`${baseUrl}/api/admin/accounts/numbers`, {
      method: 'POST',
      headers: writerHeaders,
      body: JSON.stringify({
        house: '100001',
        bonus: '100001',
        referral: '200002',
        bot: '300003',
        specialPassword: 'account-secret'
      })
    }).then((r) => r.json());
    assert.equal(numbers.ok, true);
    assert.equal(numbers.accounts.house.accountNumber, '100001');
    assert.equal(numbers.accounts.bonus.accountNumber, '100001');

    const transfer = await fetch(`${baseUrl}/api/admin/accounts/transfer`, {
      method: 'POST',
      headers: writerHeaders,
      body: JSON.stringify({
        from: 'bonus',
        to: 'house',
        amount: 50,
        specialPassword: 'account-secret'
      })
    }).then((r) => r.json());
    assert.equal(transfer.ok, true);
    assert.equal(transfer.accounts.bonus.balance, 99920);
    assert.equal(transfer.accounts.house.balance, 50);

    const wrongTransferPassword = await fetch(`${baseUrl}/api/admin/accounts/transfer`, {
      method: 'POST',
      headers: writerHeaders,
      body: JSON.stringify({
        from: 'bonus',
        to: 'house',
        amount: 10,
        specialPassword: 'wrong'
      })
    });
    assert.equal(wrongTransferPassword.status, 401);

    const wrongPassword = await fetch(`${baseUrl}/api/admin/accounts/deposit`, {
      method: 'POST',
      headers: writerHeaders,
      body: JSON.stringify({
        to: 'house',
        amount: 25,
        externalAccountNumber: 'EXT-123',
        specialPassword: 'wrong'
      })
    });
    assert.equal(wrongPassword.status, 401);

    const externalDeposit = await fetch(`${baseUrl}/api/admin/accounts/deposit`, {
      method: 'POST',
      headers: writerHeaders,
      body: JSON.stringify({
        to: 'house',
        amount: 25,
        externalAccountNumber: 'EXT-123',
        specialPassword: 'account-secret'
      })
    }).then((r) => r.json());
    assert.equal(externalDeposit.ok, true);
    assert.equal(externalDeposit.accounts.house.balance, 75);

    const forbiddenSettingsChange = await fetch(`${baseUrl}/api/admin/settings`, {
      method: 'PUT',
      headers: viewerHeaders,
      body: JSON.stringify({ minDeposit: 20 })
    });
    assert.equal(forbiddenSettingsChange.status, 403);

    const updatedSettings = await fetch(`${baseUrl}/api/admin/settings`, {
      method: 'PUT',
      headers: writerHeaders,
      body: JSON.stringify({
        appName: 'My Bingo',
        botEnabled: false,
        botWinChancePercent: 75,
        minDeposit: 20,
        minWithdraw: 25,
        entryFee: 15,
        houseCutPercent: 8
      })
    }).then((r) => r.json());
    assert.equal(updatedSettings.ok, true);
    assert.equal(updatedSettings.settings.minDeposit, 20);
    assert.equal(updatedSettings.settings.appName, 'My Bingo');
    assert.equal(updatedSettings.settings.botEnabled, false);
    assert.equal(updatedSettings.settings.botWinChancePercent, 75);
    assert.equal(updatedSettings.pendingGameChanges, false);
    assert.equal(srv.game.entryFee, 15);
    assert.equal(srv.db.minDeposit, 20);
    assert.equal(started.telegramBot.appName, 'My Bingo');
    assert.equal(srv.game.botEnabled, false);
    assert.equal(srv.game.botWinChancePercent, 75);
    assert.equal((await srv.db.getAppSettings()).minWithdraw, 25);
    assert.equal(srv.db.deposit(registration.user.id, 19).ok, false);
    assert.equal(srv.db.withdraw(registration.user.id, 24).ok, false);

    const invalidSettings = await fetch(`${baseUrl}/api/admin/settings`, {
      method: 'PUT',
      headers: writerHeaders,
      body: JSON.stringify({ cardCount: 1 })
    });
    assert.equal(invalidSettings.status, 400);
    const secretSettings = await fetch(`${baseUrl}/api/admin/settings`, {
      method: 'PUT',
      headers: writerHeaders,
      body: JSON.stringify({ DEPOSIT_VALIDATION_SECRET: 'must-not-be-editable' })
    });
    assert.equal(secretSettings.status, 400);

    const users = await fetch(`${baseUrl}/api/admin/users?search=ReadUser`, {
      headers: viewerHeaders
    }).then((r) => r.json());
    assert.equal(users.users.length, 1);
    assert.equal(users.users[0].username, 'ReadUser');

    const forbiddenAdjustment = await fetch(`${baseUrl}/api/admin/users/${registration.user.id}/balances`, {
      method: 'POST',
      headers: viewerHeaders,
      body: JSON.stringify({ cashDelta: 5, bonusDelta: 0, reason: 'Should be denied' })
    });
    assert.equal(forbiddenAdjustment.status, 403);

    const adjusted = await fetch(`${baseUrl}/api/admin/users/${registration.user.id}/balances`, {
      method: 'POST',
      headers: writerHeaders,
      body: JSON.stringify({ cashDelta: 25, bonusDelta: -5, reason: 'Correction' })
    }).then((r) => r.json());
    assert.equal(adjusted.user.balance, 75);
    assert.equal(adjusted.user.bonusBalance, 25);

    const withdrawal = srv.db.withdraw(registration.user.id, 30, {
      accountNumber: '100001',
      accountName: 'Read User'
    });
    const forbiddenApproval = await fetch(
      `${baseUrl}/api/admin/withdrawals/${withdrawal.transaction.id}/approve`,
      { method: 'POST', headers: viewerHeaders }
    );
    assert.equal(forbiddenApproval.status, 403);
    const approved = await fetch(
      `${baseUrl}/api/admin/withdrawals/${withdrawal.transaction.id}/approve`,
      { method: 'POST', headers: writerHeaders }
    ).then((r) => r.json());
    assert.equal(approved.transaction.status, 'APPROVED');

    assert.equal(srv.db.payoutWinner(registration.user.id, 12.5, 2.5, 7).ok, true);
    assert.equal(srv.db.recordRoundResult({
      roundNumber: 7,
      winner: { playerId: registration.user.id, cardId: 3, prize: 12.5 },
      pot: { totalIncome: 15, houseCut: 2.5 },
      drawnCount: 22,
      finishReason: 'BINGO_VALIDATED'
    }).ok, true);
    const winners = await fetch(`${baseUrl}/api/admin/winners`, {
      headers: viewerHeaders
    }).then((r) => r.json());
    assert.equal(winners.winners[0].roundNumber, 7);
    assert.equal(winners.winners[0].username, 'ReadUser');

    const stats = await fetch(`${baseUrl}/api/admin/stats`, {
      headers: viewerHeaders
    }).then((r) => r.json());
    assert.equal(stats.stats.userCount, 1);
    assert.equal(stats.stats.winnerCount, 1);
    assert.equal(stats.stats.roundCount, 1);
    assert.equal(stats.stats.totalPayouts, 12.5);

    const rounds = await fetch(`${baseUrl}/api/admin/rounds`, {
      headers: viewerHeaders
    }).then((r) => r.json());
    assert.equal(rounds.rounds[0].result, 'WINNER');
    assert.equal(rounds.rounds[0].drawnCount, 22);

    const roundEstimateResponse = await fetch(`${baseUrl}/api/round-duration-estimate`);
    const roundEstimate = await roundEstimateResponse.json();
    assert.equal(roundEstimateResponse.status, 200);
    assert.equal(roundEstimate.averageDrawnCount, 22);

    const suspended = await fetch(`${baseUrl}/api/admin/users/${registration.user.id}/suspension`, {
      method: 'POST',
      headers: writerHeaders,
      body: JSON.stringify({ suspended: true })
    }).then((r) => r.json());
    assert.equal(suspended.user.suspended, true);
    const forbiddenDelete = await fetch(`${baseUrl}/api/admin/users/${registration.user.id}`, {
      method: 'DELETE',
      headers: viewerHeaders
    });
    assert.equal(forbiddenDelete.status, 403);
    const deleted = await fetch(`${baseUrl}/api/admin/users/${registration.user.id}`, {
      method: 'DELETE',
      headers: writerHeaders
    }).then((r) => r.json());
    assert.equal(deleted.ok, true);
    assert.equal(srv.db.getUserById(registration.user.id), null);
    assert.equal(srv.db.getUserByTelegramId('admin-test-1'), null);
    const me = await fetch(`${baseUrl}/api/me`, {
      headers: { Authorization: `Bearer ${registration.token}` }
    });
    assert.equal(me.status, 401);
  } finally {
    await srv.stop();
  }
});

test('health endpoint requires an authenticated admin session', async () => {
  const srv = createBingoServer({
    port: 0,
    botEnabled: false,
    adminUsers: [
      { username: 'health-admin', password: 'health-password', role: 'read-only' }
    ]
  });
  const { port } = await srv.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const unauthenticated = await fetch(`${baseUrl}/health`);
    assert.equal(unauthenticated.status, 401);

    const login = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'health-admin', password: 'health-password' })
    });
    const session = await login.json();
    assert.equal(login.status, 200);

    const response = await fetch(`${baseUrl}/health`, {
      headers: { Authorization: `Bearer ${session.token}` }
    });
    const health = await response.json();
    assert.equal(response.status, 200);
    assert.equal(health.ok, true);
    assert.equal(health.dbDriver, 'memory');
  } finally {
    await srv.stop();
  }
});

test('GameManager records completed rounds without a winner', async () => {
  const db = new InMemoryDB();
  const game = new GameManager({ db, resetDelayMs: 1000 });
  try {
    await game.finishWithoutWinner('No valid Bingo');
    const [round] = db.listAdminRounds();
    assert.equal(round.roundNumber, 1);
    assert.equal(round.result, 'NO_WINNER');
    assert.equal(round.finishReason, 'No valid Bingo');
  } finally {
    game.destroy();
  }
});

test('round duration estimate averages completed rounds draw counts', async () => {
  const db = new InMemoryDB();
  db.recordRoundResult({ roundNumber: 1, drawnCount: 20 });
  db.recordRoundResult({ roundNumber: 2, drawnCount: 34 });

  assert.equal(await db.getAverageRoundDrawnCount(), 27);
});

test('server resumes round numbering after database initialization', async () => {
  class InitRequiredRoundDb extends InMemoryDB {
    constructor() {
      super();
      this.initialized = false;
      this.roundNumber = 7;
    }

    async init() {
      this.initialized = true;
      return super.init();
    }

    async setCurrentRoundNumber(roundNumber) {
      if (!this.initialized) {
        throw new Error('Database is not initialized.');
      }
      return super.setCurrentRoundNumber(roundNumber);
    }
  }

  const db = new InitRequiredRoundDb();
  const srv = createBingoServer({ db, port: 0, startTelegramBot: false });
  try {
    const started = await srv.start();
    assert.equal(started.game.roundNumber, 8);
    assert.equal(await db.getCurrentRoundNumber(), 8);
  } finally {
    await srv.stop();
  }
});

test('Rejected Bingo claims do not broadcast a round-wide state event', async () => {
  const game = new GameManager({ db: new InMemoryDB() });
  const events = [];
  game.on('stateChange', ({ eventType }) => events.push(eventType));

  try {
    game.phase = PHASES.PLAYING;
    const player = game.registerPlayer({ name: 'Claimant' });
    player.cardId = 1;

    const result = await game.claimBingo(player.id);
    assert.equal(result.ok, false);
    assert.equal(events.includes('BINGO_REJECTED'), false);
  } finally {
    game.destroy();
  }
});

test('A player can hold a next-round card during an active game', async () => {
  const db = new InMemoryDB({ initialBalance: 100, registerBonus: 0 });
  const user = db.register('NextRoundPlayer', 'pass1234').user;
  const game = new GameManager({
    db,
    entryFee: 10,
    botEnabled: true,
    botWinChancePercent: 100,
    drawIntervalMs: 10000
  });

  try {
    game.phase = PHASES.PLAYING;
    const player = game.registerPlayer({ userId: user.id, name: user.username });
    const result = await game.selectCard(player.id, 7);

    assert.equal(result.ok, true);
    assert.equal(result.nextRound, true);
    assert.equal(player.nextRoundCardId, 7);
    assert.equal(game.nextRoundClaims.get(7), player.id);
    assert.equal(db.getUserById(user.id).balance, 90);

    const released = await game.releaseCard(player.id);
    assert.equal(released.ok, true);
    assert.equal(released.nextRound, true);
    assert.equal(player.nextRoundCardId, null);
    assert.equal(game.nextRoundClaims.has(7), false);
    assert.equal(db.getUserById(user.id).balance, 100);

    assert.equal((await game.selectCard(player.id, 8)).ok, true);
    assert.equal(player.nextRoundCardId, 8);
    assert.equal(db.getUserById(user.id).balance, 90);

    const state = game.getPublicStateForPlayer(player.id, { includeCards: true });
    assert.equal(state.me.nextRoundCardId, 8);
    assert.equal(state.nextRoundClaims[8].playerId, player.id);
    assert.equal(state.nextRoundCards.length, 100);

    game.startNewRound();
    assert.equal(player.cardId, 8);
    assert.equal(player.nextRoundCardId, null);
    assert.equal(game.cardClaims.get(8), player.id);
    assert.equal(game.phase, PHASES.SELECTING);
  } finally {
    game.destroy();
  }
});

test('Bot selects a random available card', () => {
  const game = new GameManager({
    db: new InMemoryDB(),
    botEnabled: true,
    botWinChancePercent: 100
  });
  const originalRandom = Math.random;

  try {
    game.cardClaims.clear();
    for (let cardId = 1; cardId <= 99; cardId += 1) {
      game.cardClaims.set(cardId, `player-${cardId}`);
    }
    Math.random = () => 0.99;
    game.ensureBotPlayer();
    assert.equal(game.players.get('system-bot-player').cardId, 100);
  } finally {
    Math.random = originalRandom;
    game.destroy();
  }
});

test('Managed bots start selection at the player minimum and join before it closes', async () => {
  const db = new InMemoryDB({ initialBalance: 100, registerBonus: 0 });
  db.houseBalance = 1000;
  for (let index = 1; index <= 8; index += 1) {
    const result = await db.createManagedBot({
      name: `ManagedBot${index}`,
      type: 'visible',
      balance: 100
    });
    assert.equal(result.ok, true);
  }

  const game = new GameManager({
    db,
    selectionDurationMs: 800,
    drawIntervalMs: 10000
  });
  const originalRandom = Math.random;
  try {
    const immediatelySelected = Array.from(game.players.values()).filter(
      (player) => player.isManagedBot && player.cardId !== null
    );
    assert.equal(immediatelySelected.length, 0);

    const delays = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.99];
    Math.random = () => delays.length ? delays.shift() : 0.5;
    const selectionStarted = new Promise((resolve) => {
      const onStateChange = ({ eventType }) => {
        if (eventType === 'SELECTION_STARTED') {
          game.off('stateChange', onStateChange);
          resolve();
        }
      };
      game.on('stateChange', onStateChange);
    });

    await selectionStarted;
    assert.equal(game.phase, PHASES.SELECTING);
    const selectionEndsAt = game.selectionEndsAt;
    const botsAtSelectionStart = Array.from(game.players.values()).filter(
      (player) => player.isManagedBot && player.cardId !== null
    );
    assert.equal(botsAtSelectionStart.length, 2);

    await new Promise((resolve) => setTimeout(resolve, 600));
    const selectedBots = Array.from(game.players.values()).filter(
      (player) => player.isManagedBot && player.cardId !== null
    );
    assert.equal(selectedBots.length, 8);
    assert.equal(game.phase, PHASES.SELECTING);
    assert.equal(game.selectionEndsAt, selectionEndsAt);

    await new Promise((resolve) => setTimeout(resolve, Math.max(0, selectionEndsAt - Date.now() + 20)));
    assert.equal(game.phase, PHASES.PLAYING);
    assert.equal(
      Array.from(game.players.values()).filter(
        (player) => player.isManagedBot && player.cardId !== null
      ).length,
      8
    );
  } finally {
    Math.random = originalRandom;
    game.destroy();
  }
});

test('Players in the current round cannot see or hold next-round cards', async () => {
  const db = new InMemoryDB({ initialBalance: 100, registerBonus: 0 });
  const user = db.register('ActiveRoundPlayer', 'pass1234').user;
  const game = new GameManager({ db, entryFee: 10 });

  try {
    game.phase = PHASES.PLAYING;
    const player = game.registerPlayer({ userId: user.id, name: user.username });
    player.cardId = 3;

    const result = await game.selectCard(player.id, 7);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'You are already in the current round.');
    assert.equal(player.nextRoundCardId, null);

    const state = game.getPublicStateForPlayer(player.id, { includeCards: true });
    assert.equal(state.nextRoundCards, undefined);
  } finally {
    game.destroy();
  }
});

test('Bot wins with a configurable 100 percent chance', async () => {
  const db = new InMemoryDB({ initialBalance: 100, registerBonus: 0 });
  const user = db.register('HumanPlayer', 'pass1234').user;
  const game = new GameManager({
    db,
    entryFee: 10,
    botEnabled: true,
    botWinChancePercent: 100
  });

  try {
    const player = game.registerPlayer({ userId: user.id, name: user.username });
    assert.equal((await game.selectCard(player.id, 2)).ok, true);
    assert.equal(game.cardClaims.size, 2);
    assert.equal(game.players.get('system-bot-player').isBot, true);
    const firstBotName = game.players.get('system-bot-player').name;
    game.startNewRound();
    assert.notEqual(game.players.get('system-bot-player').name, firstBotName);
    assert.doesNotMatch(game.players.get('system-bot-player').name, /bot/i);
    assert.equal((await game.selectCard(player.id, 2)).ok, true);
    assert.equal(game.cardClaims.size, 2);

    game.phase = PHASES.SELECTING;
    game.startRoundPlay();
    assert.equal(game.phase, PHASES.PLAYING);
    assert.equal(game.drawnNumbers.length, 0);
    for (let draw = 0; draw < 8; draw += 1) {
      game.drawNextBall();
      assert.equal(game.phase, PHASES.PLAYING);
    }
    game.drawNextBall();
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.equal(game.phase, PHASES.FINISHED);
    assert.equal(game.winner.playerId, 'system-bot-player');
    assert.equal(game.winner.prize, 18);
    assert.equal(game.drawnNumbers.length, 9);
    assert.equal(db.botBalance, 99998);
    assert.equal(db.houseBalance, 2);
    assert.equal(db.getAdminStats().botBalance, 99998);
    assert.equal(db.getAdminStats().winnerCount, 0);
    assert.equal(db.getAdminStats().totalPayouts, 0);
  } finally {
    game.destroy();
  }
});

test('System bot can fail to win when its configured chance is below 100 percent', () => {
  const game = new GameManager({
    db: new InMemoryDB(),
    botEnabled: true,
    botWinChancePercent: 50,
    minPlayers: 1,
    drawIntervalMs: 10000
  });
  const originalRandom = Math.random;

  try {
    Math.random = () => 0.99;
    game.phase = PHASES.SELECTING;
    game.startRoundPlay();
    for (let draw = 0; draw < 9; draw += 1) {
      game.drawNextBall();
    }

    assert.equal(game.phase, PHASES.PLAYING);
    assert.equal(game.winner, null);
    assert.equal(game.systemBotWinPending, false);
  } finally {
    Math.random = originalRandom;
    game.destroy();
  }
});

test('Bot can be completely disabled', () => {
  const game = new GameManager({
    db: new InMemoryDB(),
    botEnabled: false,
    botWinChancePercent: 100
  });

  try {
    assert.equal(game.players.has('system-bot-player'), false);
    assert.equal(game.cardClaims.size, 0);
  } finally {
    game.destroy();
  }
});

test('Deleting a user removes their runtime game card', async () => {
  const db = new InMemoryDB({ initialBalance: 100, registerBonus: 0 });
  const user = db.register('DeleteMe', 'pass1234').user;
  const game = new GameManager({ db, entryFee: 10 });

  try {
    const player = game.registerPlayer({ userId: user.id, name: user.username });
    assert.equal((await game.selectCard(player.id, 5)).ok, true);
    game.deletePlayer(player.id);
    assert.equal(game.players.has(player.id), false);
    assert.equal(game.cardClaims.has(5), false);
  } finally {
    game.destroy();
  }
});

test('Bot does not join when its account cannot afford the entry fee', () => {
  const db = new InMemoryDB({ botAccountBalance: 5 });
  const game = new GameManager({
    db,
    entryFee: 10,
    botEnabled: true,
    botWinChancePercent: 100
  });

  try {
    assert.equal(game.players.has('system-bot-player'), false);
    assert.equal(game.cardClaims.size, 0);
    assert.equal(db.botBalance, 5);
  } finally {
    game.destroy();
  }
});

test('GameManager applies round-rule changes at the next round boundary', () => {
  const game = new GameManager({ db: new InMemoryDB(), entryFee: 10 });
  try {
    game.phase = PHASES.PLAYING;
    const update = game.updateSettings({ entryFee: 15 });
    assert.equal(update, 'next-round');
    assert.equal(game.entryFee, 10);
    assert.equal(game.pendingSettings.entryFee, 15);

    game.startNewRound();
    assert.equal(game.entryFee, 15);
    assert.equal(game.pendingSettings, null);
  } finally {
    game.destroy();
  }
});
