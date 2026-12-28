(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const loginView = $('loginView');
  const dashboardView = $('dashboardView');
  const loginMessage = $('loginMessage');
  const dashboardMessage = $('dashboardMessage');
  let token = sessionStorage.getItem('bingo_admin_token') || '';
  let admin = null;
  let selectedUserId = null;
  let userSearchTimer = null;
  let refreshTimer = null;
  let aviatorSettingsDirty = false;
  let simulationBots = [], simulationKey = '', editingSimulation = null, savingSimulation = false;

  function showMessage(element, message = '') {
    element.textContent = message;
  }

  function money(value) {
    return `${Number(value || 0).toFixed(2)} ETB`;
  }

  function date(value) {
    return value ? new Date(Number(value)).toLocaleString() : '—';
  }

  function cell(row, value) {
    const td = document.createElement('td');
    td.textContent = value == null || value === '' ? '—' : String(value);
    row.appendChild(td);
    return td;
  }

  function emptyRow(tbody, columns, message) {
    const row = document.createElement('tr');
    const td = cell(row, message);
    td.colSpan = columns;
    tbody.replaceChildren(row);
  }

  async function api(url, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(url, {
      ...options,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });
    let data;
    const raw = await response.text();
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {
      throw new Error(`Server returned invalid response (${response.status}).`);
    }
    if (response.status === 401 && token) {
      clearSession();
      throw new Error('Your admin session expired. Please sign in again.');
    }
    if (!response.ok || !data.ok) throw new Error(data.reason || 'Request failed.');
    return data;
  }

  function clearSession() {
    token = '';
    admin = null;
    selectedUserId = null;
    sessionStorage.removeItem('bingo_admin_token');
    if (refreshTimer) clearInterval(refreshTimer);
    refreshTimer = null;
    dashboardView.classList.add('hidden');
    loginView.classList.remove('hidden');
  }

  function showDashboard() {
    loginView.classList.add('hidden');
    dashboardView.classList.remove('hidden');
    $('adminIdentity').textContent = `${admin.username} · ${admin.role}`;
    const writable = ['read-write', 'super-admin'].includes(admin.role);
    document.querySelectorAll('.super-only').forEach((element) => {
      element.classList.toggle('hidden', admin.role !== 'super-admin');
    });
    $('balanceFormWrap').classList.toggle('hidden', !writable);
    $('settingsFields').disabled = !writable;
    $('saveSettingsBtn').classList.toggle('hidden', !writable);
    $('accountNumbersFields').disabled = !writable;
    $('accountDepositFields').disabled = !writable;
    $('accountTransferFields').disabled = !writable;
    $('botCreateFields').disabled = !writable;
    $('aviatorSettingsFields').disabled = !writable;
    $('simulationFields').disabled = !writable;
    $('saveAviatorSettings').classList.toggle('hidden', !writable);
    $('createBotBtn').classList.toggle('hidden', !writable);
    $('saveAccountNumbersBtn').classList.toggle('hidden', !writable);
    $('depositAccountBtn').classList.toggle('hidden', !writable);
    $('transferAccountBtn').classList.toggle('hidden', !writable);
    loadOverview().catch((error) => showMessage(dashboardMessage, error.message));
    loadSettings().catch((error) => showMessage(dashboardMessage, error.message));
    if (refreshTimer) clearInterval(refreshTimer);
    refreshTimer = setInterval(() => {
      loadOverview().catch((error) => showMessage(dashboardMessage, error.message));
      if (!$('section-game').classList.contains('hidden')) {
        loadGame().catch((error) => showMessage(dashboardMessage, error.message));
      }
      if (!$('section-aviator').classList.contains('hidden')) {
        loadAviator().catch((error) => showMessage(dashboardMessage, error.message));
      }
    }, 20000);
  }

  async function loadOverview() {
    const [statsData, gameData] = await Promise.all([
      api('/api/admin/stats'),
      api('/api/admin/game')
    ]);
    const stats = statsData.stats;
    const state = gameData.state;
    $('statUsers').textContent = stats.userCount;
    $('statRounds').textContent = stats.roundCount;
    $('statTransactions').textContent = stats.transactionCount;
    const winnerLabel = stats.winnerCount === 1 ? 'win' : 'wins';
    $('statPayouts').textContent =
      `${money(stats.totalPayouts)} · ${stats.winnerCount} ${winnerLabel}`;
    $('statHouse').textContent = money(stats.houseBalance);
    $('statBonusAccount').textContent = money(stats.bonusAccountBalance);
    $('statReferralAccount').textContent = money(stats.referralAccountBalance);
    $('statBotBalance').textContent = money(stats.botBalance);
    $('statDeposits').textContent = money(stats.totalDeposits);
    $('statWithdrawals').textContent = money(stats.totalWithdrawals);
    $('overviewRound').textContent = `#${state.roundNumber}`;
    $('overviewPhase').textContent = state.phase;
    $('overviewPlayers').textContent = state.players.length;
    $('overviewClaims').textContent = Object.keys(state.claims).length;
    showMessage(dashboardMessage);
  }

  async function loadAnalytics() {
    const data = await api('/api/admin/analytics');
    const analytics = data.analytics;
    $('analyticsDeposits').textContent = money(analytics.totalDeposits);
    $('analyticsWithdrawals').textContent = money(analytics.totalWithdrawals);
    $('analyticsWinnerPayouts').textContent = money(analytics.totalPayouts);
    $('analyticsHouseCommission').textContent = money(analytics.totalHouseCommission);
    $('analyticsBonusSpent').textContent = money(analytics.totalBonusSpent);
    $('analyticsReferralSpent').textContent = money(analytics.totalReferralSpent);
    $('analyticsBotEntryFees').textContent = money(analytics.totalBotEntryFees);
    $('analyticsBotPrizes').textContent = money(analytics.totalBotPrizePayouts);
    $('analyticsExternalDeposits').textContent = money(analytics.totalExternalDeposits);
    $('analyticsNetProfit').textContent = money(analytics.netProfit);
    $('analyticsProfitStatus').textContent = analytics.profitStatus;

    const labels = {
      house: 'House',
      bonus: 'Bonus',
      referral: 'Referral',
      bot: 'Bot'
    };
    const tbody = $('analyticsAccountsBody');
    tbody.replaceChildren();
    for (const [type, account] of Object.entries(analytics.accounts)) {
      const row = document.createElement('tr');
      cell(row, labels[type]);
      cell(row, money(account.balance));
      cell(row, account.accountNumber || '—');
      tbody.appendChild(row);
    }

    const numbersForm = $('accountNumbersForm');
    for (const [type, account] of Object.entries(analytics.accounts)) {
      const field = numbersForm.elements.namedItem(type);
      if (field) field.value = account.accountNumber || '';
    }
  }

  async function loadUsers(search = '') {
    const data = await api(`/api/admin/users?search=${encodeURIComponent(search)}`);
    const tbody = $('usersBody');
    tbody.replaceChildren();
    $('usersEmpty').classList.toggle('hidden', data.users.length > 0);
    for (const user of data.users) {
      const row = document.createElement('tr');
      row.dataset.userId = user.id;
      cell(row, user.username);
      cell(row, user.phoneNumber);
      cell(row, money(user.balance));
      cell(row, money(user.bonusBalance));
      const status = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = `status-pill ${user.suspended ? 'suspended' : 'active'}`;
      badge.textContent = user.suspended ? 'Suspended' : 'Active';
      status.appendChild(badge);
      row.appendChild(status);
      cell(row, date(user.createdAt));
      row.addEventListener('click', () => loadUser(user.id).catch(showError));
      tbody.appendChild(row);
    }
    showMessage(dashboardMessage);
  }

  async function loadUser(userId) {
    const data = await api(`/api/admin/users/${encodeURIComponent(userId)}`);
    const user = data.user;
    selectedUserId = user.id;
    $('userDetail').classList.remove('hidden');
    $('userDetailName').textContent = `${user.username} · ${money(user.balance)} cash · ${money(user.bonusBalance)} bonus`;
    $('userDetailMeta').textContent = `ID ${user.id} · ${user.phoneNumber || 'No phone'} · Telegram ${user.telegramId || '—'} · Joined ${date(user.createdAt)}`;
    const suspendButton = $('suspendUserBtn');
    suspendButton.classList.toggle('hidden', !['read-write', 'super-admin'].includes(admin.role));
    suspendButton.textContent = user.suspended ? 'Unsuspend account' : 'Suspend account';
    suspendButton.dataset.suspended = String(user.suspended);
    $('deleteUserBtn').classList.toggle('hidden', !['read-write', 'super-admin'].includes(admin.role));

    const tbody = $('userTransactionsBody');
    tbody.replaceChildren();
    if (!data.transactions.length) {
      emptyRow(tbody, 5, 'No transactions.');
    } else {
      for (const tx of data.transactions) {
        const row = document.createElement('tr');
        cell(row, date(tx.time));
        cell(row, tx.type);
        cell(row, tx.status);
        cell(row, money(tx.amount));
        cell(row, tx.note);
        tbody.appendChild(row);
      }
    }
    showMessage(dashboardMessage);
  }

  async function loadTransactions() {
    const type = $('transactionType').value;
    const data = await api(`/api/admin/transactions?type=${encodeURIComponent(type)}`);
    const tbody = $('transactionsBody');
    tbody.replaceChildren();
    if (!data.transactions.length) {
    emptyRow(tbody, 7, 'No transactions found.');
      return;
    }
    for (const tx of data.transactions) {
      const row = document.createElement('tr');
      cell(row, date(tx.time));
      cell(row, tx.username);
      cell(row, tx.type);
      cell(row, tx.status);
      cell(row, money(tx.amount));
      cell(row, [tx.transactionId, tx.note].filter(Boolean).join(' · '));
      const actions = document.createElement('td');
      if (admin.role === 'super-admin') {
        const edit = document.createElement('button');
        edit.type = 'button';
        edit.className = 'btn btn-ghost btn-xs';
        edit.textContent = 'Edit';
        edit.addEventListener('click', async () => {
          const amount = window.prompt('Transaction amount', tx.amount);
          if (amount === null) return;
          const status = window.prompt('Transaction status', tx.status);
          if (status === null) return;
          const note = window.prompt('Transaction note', tx.note || '');
          if (note === null) return;
          try {
            await api(`/api/admin/transactions/${encodeURIComponent(tx.id)}`, {
              method: 'PUT',
              body: { amount: Number(amount), status, note }
            });
            await loadTransactions();
          } catch (error) { showError(error); }
        });
        actions.append(edit);
      } else actions.textContent = '—';
      row.append(actions);
      tbody.appendChild(row);
    }
  }

  async function loadWithdrawals() {
    const status = $('withdrawalStatus').value;
    const data = await api(`/api/admin/withdrawals?status=${encodeURIComponent(status)}`);
    const tbody = $('withdrawalsBody');
    tbody.replaceChildren();
    if (!data.withdrawals.length) {
      emptyRow(tbody, 6, 'No withdrawals found.');
      return;
    }
    for (const tx of data.withdrawals) {
      const row = document.createElement('tr');
      cell(row, date(tx.time));
      cell(row, tx.username);
      cell(row, money(tx.amountAbs));
      cell(row, `${tx.accountNumber || '—'}${tx.accountName ? ` · ${tx.accountName}` : ''}`);
      cell(row, tx.status);
      const actions = document.createElement('td');
      actions.className = 'row-actions';
      if (tx.status === 'PENDING' && ['read-write', 'super-admin'].includes(admin.role)) {
        const approve = document.createElement('button');
        approve.className = 'btn btn-gold btn-xs';
        approve.type = 'button';
        approve.textContent = 'Approve';
        approve.addEventListener('click', async () => {
          try {
            await api(`/api/admin/withdrawals/${encodeURIComponent(tx.id)}/approve`, { method: 'POST', body: {} });
            await Promise.all([loadWithdrawals(), loadTransactions(), loadOverview()]);
          } catch (error) {
            showError(error);
          }
        });
        const reject = document.createElement('button');
        reject.className = 'btn btn-ghost btn-xs';
        reject.type = 'button';
        reject.textContent = 'Reject & refund';
        reject.addEventListener('click', async () => {
          const reason = window.prompt('Reason for rejection:', 'Rejected by admin');
          if (reason === null) return;
          try {
            await api(`/api/admin/withdrawals/${encodeURIComponent(tx.id)}/reject`, {
              method: 'POST',
              body: { reason }
            });
            await Promise.all([loadWithdrawals(), loadTransactions(), loadOverview()]);
          } catch (error) {
            showError(error);
          }
        });
        actions.append(approve, reject);
      } else {
        actions.textContent = '—';
      }
      row.appendChild(actions);
      tbody.appendChild(row);
    }
  }

  async function loadWinners() {
    const data = await api('/api/admin/winners');
    const tbody = $('winnersBody');
    tbody.replaceChildren();
    if (!data.winners.length) {
      emptyRow(tbody, 5, 'No winner payouts recorded.');
      return;
    }
    for (const winner of data.winners) {
      const row = document.createElement('tr');
      cell(row, date(winner.time));
      cell(row, winner.roundNumber ? `#${winner.roundNumber}` : '—');
      cell(row, winner.username);
      cell(row, money(winner.amount));
      cell(row, winner.note);
      tbody.appendChild(row);
    }
  }

  async function loadRounds() {
    const data = await api('/api/admin/rounds');
    const tbody = $('roundsBody');
    tbody.replaceChildren();
    if (!data.rounds.length) {
      emptyRow(tbody, 8, 'No completed rounds recorded.');
      return;
    }
    for (const round of data.rounds) {
      const row = document.createElement('tr');
      cell(row, date(round.time));
      cell(row, `#${round.roundNumber}`);
      cell(row, round.result);
      cell(row, round.winnerName);
      cell(row, money(round.prize));
      cell(row, money(round.totalIncome));
      cell(row, round.drawnCount);
      cell(row, round.finishReason);
      tbody.appendChild(row);
    }
  }

  async function loadGame() {
    const data = await api('/api/admin/game');
    const state = data.state;
    $('gameRound').textContent = `#${state.roundNumber}`;
    $('gamePhase').textContent = state.phase;
    $('gamePlayers').textContent = state.players.length;
    $('gameClaims').textContent = Object.keys(state.claims).length;
    $('gameDrawn').textContent = `${state.drawnNumbers.length} / 75`;
    $('gamePrize').textContent = money(state.pot.winnerPrize);
    $('gameDrawnNumbers').textContent = state.drawnLabels.length
      ? state.drawnLabels.join(', ')
      : 'None';
    const playersBody = $('gamePlayersBody');
    playersBody.replaceChildren();
    if (!state.players.length) {
      emptyRow(playersBody, 3, 'No players connected.');
    } else {
      for (const player of state.players) {
        const row = document.createElement('tr');
        cell(row, player.name);
        cell(row, player.cardId ? `#${player.cardId}` : 'Watching');
        cell(row, player.connected ? 'Connected' : 'Disconnected');
        playersBody.appendChild(row);
      }
    }
    const activity = $('gameActivity');
    activity.replaceChildren();
    for (const entry of state.activityLog.slice(0, 20)) {
      const item = document.createElement('li');
      item.textContent = `${new Date(entry.time).toLocaleTimeString()} · ${entry.message}`;
      activity.appendChild(item);
    }
    if (!state.activityLog.length) {
      const item = document.createElement('li');
      item.textContent = 'No recent activity.';
      activity.appendChild(item);
    }
  }

  function renderAviator(data) {
    const a = data.aviator;
    renderSimulations(a.simulations || []);
    $('aviatorRound').textContent = a.id ? a.id.slice(0, 8) : '—';
    $('aviatorPhase').textContent = a.phase || '—';
    $('aviatorCurrent').textContent = a.totals.current;
    $('aviatorQueued').textContent = a.totals.queued;
    $('aviatorStake').textContent = money(a.totals.stake);
    $('aviatorPaid').textContent = money(a.totals.paid);
    if (!aviatorSettingsDirty) {
      const fields = $('aviatorSettingsForm').elements;
      fields.enabled.checked = a.enabled;
      fields.minBet.value = a.minBet;
      fields.maxBet.value = a.maxBet;
    }
    const bets = $('aviatorBetsBody');
    bets.replaceChildren();
    const rows = [...a.current, ...a.next];
    if (!rows.length) emptyRow(bets, 7, 'No current or queued bets.');
    for (const bet of rows) {
      const row = document.createElement('tr');
      cell(row, bet.round);
      cell(row, bet.username);
      cell(row, bet.slot + 1);
      cell(row, money(bet.stake));
      cell(row, bet.target ? Number(bet.target).toFixed(2) + 'x' : '—');
      cell(row, bet.state);
      cell(row, money(bet.payout));
      bets.appendChild(row);
    }
    const rounds = $('aviatorRoundsBody');
    rounds.replaceChildren();
    if (!a.rounds.length) emptyRow(rounds, 6, 'No completed flights in this server session.');
    for (const round of a.rounds) {
      const row = document.createElement('tr');
      cell(row, date(round.time));
      cell(row, round.id.slice(0, 8));
      cell(row, Number(round.crash).toFixed(2) + 'x');
      cell(row, round.bets);
      cell(row, money(round.stake));
      cell(row, money(round.paid));
      rounds.appendChild(row);
    }
    if (!data.transactions) return;
    const transactions = $('aviatorTransactionsBody');
    transactions.replaceChildren();
    if (!data.transactions.length) emptyRow(transactions, 5, 'No Aviator wallet activity.');
    for (const tx of data.transactions) {
      const row = document.createElement('tr');
      cell(row, date(tx.time));
      cell(row, tx.username || 'House');
      cell(row, tx.type);
      cell(row, money(tx.amount));
      cell(row, tx.note || tx.id);
      transactions.appendChild(row);
    }
  }

  function renderSimulations(bots) {
    const key = JSON.stringify(bots) + ':' + Boolean(admin && ['read-write', 'super-admin'].includes(admin.role));
    if (key === simulationKey) return;
    simulationKey = key;
    simulationBots = bots;
    const body = $('simulationsBody');
    body.replaceChildren();
    if (!bots.length) { emptyRow(body, 5, 'No simulated players.'); return; }
    const writable = admin && ['read-write', 'super-admin'].includes(admin.role);
    for (const bot of bots) {
      const row = document.createElement('tr');
      cell(row, bot.name);
      cell(row, bot.minStake + ' – ' + bot.maxStake);
      cell(row, bot.minExit + 'x – ' + bot.maxExit + 'x');
      cell(row, bot.enabled ? 'Yes' : 'No');
      const actions = document.createElement('td');
      for (const [label, handler] of [
        ['Edit', () => editSimulation(bot)],
        [bot.enabled ? 'Disable' : 'Enable', () => saveSimulations(simulationBots.map(b => b.id === bot.id ? {...b, enabled:!b.enabled} : b))],
        ['Delete', () => { if (window.confirm('Delete this simulated player?')) saveSimulations(simulationBots.filter(b => b.id !== bot.id)); }]
      ]) {
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'btn btn-ghost'; button.textContent = label;
        button.disabled = !writable; button.onclick = handler; actions.append(button);
      }
      row.append(actions); body.append(row);
    }
  }
  function editSimulation(bot) {
    editingSimulation = bot.id;
    const fields = $('simulationForm').elements;
    for (const key of ['name', 'minStake', 'maxStake', 'minExit', 'maxExit']) fields[key].value = bot[key];
    fields.enabled.checked = bot.enabled;
    $('simulationLegend').textContent = 'Edit simulated player';
    $('cancelSimulationEdit').hidden = false;
    fields.name.focus();
  }
  function resetSimulation() {
    editingSimulation = null;
    $('simulationForm').reset();
    $('simulationLegend').textContent = 'Create simulated player';
    $('cancelSimulationEdit').hidden = true;
  }
  async function saveSimulations(bots) {
    if (savingSimulation) return;
    savingSimulation = true;
    const status = $('simulationStatus');
    try {
      const data = await api('/api/admin/aviator/simulations', {method:'PUT', body:{bots}});
      renderAviator(data);
      resetSimulation();
      showMessage(status, 'Simulated players saved. Changes apply next round.');
    } catch (error) { showMessage(status, error.message); }
    finally { savingSimulation = false; }
  }
  $('cancelSimulationEdit').onclick = resetSimulation;
  $('simulationForm').addEventListener('submit', event => {
    event.preventDefault();
    const f = event.currentTarget.elements;
    const bot = {name:f.name.value.trim(), enabled:f.enabled.checked};
    for (const key of ['minStake', 'maxStake', 'minExit', 'maxExit']) bot[key] = Number(f[key].value);
    if (editingSimulation) bot.id = editingSimulation;
    saveSimulations(editingSimulation ? simulationBots.map(b => b.id === editingSimulation ? bot : b) : [...simulationBots, bot]);
  });

  async function loadAviator() {
    renderAviator(await api('/api/admin/aviator'));
  }

  async function loadSettings() {
    const data = await api('/api/admin/settings');
    const form = $('settingsForm');
    for (const [key, value] of Object.entries(data.settings)) {
      const field = form.elements.namedItem(key);
      if (field) {
        if (field.type === 'checkbox') field.checked = Boolean(value);
        else field.value = value;
      }
    }
    const appName = data.settings.appName || 'Bingo 75';
    document.title = `${appName} — Admin`;
    $('adminAppName').textContent = `${appName} Admin`;
    $('settingsStatus').textContent = data.pendingGameChanges
      ? 'Saved game changes are waiting for the next round.'
      : 'Game settings are active.';
  }

  function showError(error) {
    showMessage(dashboardMessage, error.message || 'Request failed.');
  }

  async function loadBots() {
    const data = await api('/api/admin/bots');
    const tbody = $('botsBody');
    tbody.replaceChildren();
    if (!data.bots.length) {
      emptyRow(tbody, 5, 'No managed bots created.');
      return;
    }
    for (const bot of data.bots) {
      const row = document.createElement('tr');
      cell(row, bot.name);
      cell(row, bot.type === 'hidden' ? 'Hidden house' : 'Visible');
      cell(row, money(bot.balance));
      const enabledCell = document.createElement('td');
      const enabled = document.createElement('input');
      enabled.type = 'checkbox';
      enabled.checked = bot.enabled;
      enabled.disabled = !['read-write', 'super-admin'].includes(admin.role);
      enabled.addEventListener('change', async () => {
        try {
          await api(`/api/admin/bots/${encodeURIComponent(bot.id)}`, { method: 'PUT', body: { enabled: enabled.checked } });
          await loadBots();
        } catch (error) { showError(error); }
      });
      enabledCell.append(enabled);
      row.append(enabledCell);
      const actions = document.createElement('td');
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'btn btn-ghost';
      edit.textContent = 'Edit';
      edit.disabled = !['read-write', 'super-admin'].includes(admin.role);
      edit.addEventListener('click', () => editBot(bot));
      const account = document.createElement('button');
      account.type = 'button';
      account.className = 'btn btn-ghost';
      account.textContent = bot.type === 'visible' ? 'Manage account' : 'No player account';
      account.disabled =
        bot.type !== 'visible' ||
        !['read-write', 'super-admin'].includes(admin.role);
      account.addEventListener('click', () => adjustBotAccount(bot));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn btn-ghost';
      remove.textContent = 'Delete';
      remove.disabled = !['read-write', 'super-admin'].includes(admin.role);
      remove.addEventListener('click', async () => {
        if (!window.confirm(`Delete bot "${bot.name}"?`)) return;
        try {
          await api(`/api/admin/bots/${encodeURIComponent(bot.id)}`, { method: 'DELETE', body: {} });
          await loadBots();
        } catch (error) { showError(error); }
      });
      actions.append(edit, account, remove);
      row.append(actions);
      tbody.append(row);
    }
  }

  async function adjustBotAccount(bot) {
    const amountText = window.prompt(
      `Add or deduct ETB for ${bot.name}. Use a negative number to deduct:`,
      '0'
    );
    if (amountText === null) return;
    const amount = Number(amountText);
    if (!Number.isFinite(amount) || amount === 0) {
      showError(new Error('Adjustment amount must be non-zero.'));
      return;
    }
    const reason = window.prompt('Adjustment reason:', 'Admin bot account adjustment');
    if (reason === null) return;
    try {
      await api(`/api/admin/bots/${encodeURIComponent(bot.id)}/balance`, {
        method: 'POST',
        body: { amount, reason }
      });
      await loadBots();
    } catch (error) { showError(error); }
  }

  async function loadAds() {
    const data = await api('/api/admin/ads');
    const tbody = $('adsBody');
    tbody.replaceChildren();
    if (!data.ads.length) {
      emptyRow(tbody, 6, 'No advertisements created.');
      return;
    }
    for (const ad of data.ads) {
      const row = document.createElement('tr');
      cell(row, ad.name);
      cell(row, ad.placement);
      cell(row, ad.title);
      const enabled = document.createElement('td');
      enabled.textContent = ad.enabled ? 'Yes' : 'No';
      row.append(enabled);
      cell(row, `${ad.startsAt ? date(ad.startsAt) : 'Now'} – ${ad.endsAt ? date(ad.endsAt) : 'No end'}`);
      const actions = document.createElement('td');
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'btn btn-ghost btn-xs';
      toggle.textContent = ad.enabled ? 'Disable' : 'Enable';
      toggle.disabled = !['read-write', 'super-admin'].includes(admin.role);
      toggle.addEventListener('click', async () => {
        await api(`/api/admin/ads/${encodeURIComponent(ad.id)}`, {
          method: 'PUT',
          body: { enabled: !ad.enabled }
        });
        await loadAds();
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn btn-ghost btn-xs';
      remove.textContent = 'Delete';
      remove.disabled = !['read-write', 'super-admin'].includes(admin.role);
      remove.addEventListener('click', async () => {
        if (!window.confirm(`Delete ad "${ad.name}"?`)) return;
        await api(`/api/admin/ads/${encodeURIComponent(ad.id)}`, { method: 'DELETE', body: {} });
        await loadAds();
      });
      actions.append(toggle, remove);
      row.append(actions);
      tbody.append(row);
    }
  }

  async function editBot(bot) {
    const name = window.prompt('Bot name', bot.name);
    if (name === null) return;
    const type = window.prompt('Bot type (visible or hidden)', bot.type);
    if (type === null) return;
    try {
      await api(`/api/admin/bots/${encodeURIComponent(bot.id)}`, {
        method: 'PUT',
        body: { name, type }
      });
      await loadBots();
    } catch (error) { showError(error); }
  }

  async function loadAdmins() {
    const data = await api('/api/admin/admins');
    const tbody = $('adminsBody');
    tbody.replaceChildren();
    for (const item of data.admins) {
      const row = document.createElement('tr');
      cell(row, item.username);
      cell(row, item.role);
      cell(row, item.enabled ? 'Yes' : 'No');
      const actions = document.createElement('td');
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'btn btn-ghost btn-xs';
      edit.textContent = 'Edit';
      edit.addEventListener('click', async () => {
        const username = window.prompt('Username', item.username);
        if (username === null) return;
        const role = window.prompt('Role (read-only, read-write, super-admin)', item.role);
        if (role === null) return;
        const password = window.prompt('New password (leave blank to keep current)', '');
        if (password === null) return;
        const updates = { username, role };
        if (password) updates.password = password;
        try {
          await api(`/api/admin/admins/${encodeURIComponent(item.id)}`, { method: 'PUT', body: updates });
          await loadAdmins();
        } catch (error) { showError(error); }
      });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn btn-ghost btn-xs';
      remove.textContent = 'Delete';
      remove.addEventListener('click', async () => {
        if (!window.confirm(`Delete admin "${item.username}"?`)) return;
        try {
          await api(`/api/admin/admins/${encodeURIComponent(item.id)}`, { method: 'DELETE', body: {} });
          await loadAdmins();
        } catch (error) { showError(error); }
      });
      actions.append(edit, remove);
      row.append(actions);
      tbody.append(row);
    }
  }

  async function loadIntegrations() {
    const data = await api('/api/admin/integrations');
    const form = $('integrationsForm');
    form.elements.depositAccountName.value = data.integrations.depositAccountName || '';
    form.elements.depositAccountNumber.value = data.integrations.depositAccountNumber || '';
    form.elements.depositValidationUsername.value = data.integrations.depositValidationUsername || '';
  }

  async function loadSection(section) {
    showMessage(dashboardMessage);
    if (section === 'overview') await loadOverview();
    if (section === 'users') await loadUsers($('userSearch').value.trim());
    if (section === 'transactions') await Promise.all([loadTransactions(), loadWithdrawals()]);
    if (section === 'winners') await loadWinners();
    if (section === 'rounds') await loadRounds();
    if (section === 'game') await loadGame();
    if (section === 'aviator') await loadAviator();
    if (section === 'analytics') await loadAnalytics();
    if (section === 'bots') await loadBots();
    if (section === 'ads') await loadAds();
    if (section === 'admins') await loadAdmins();
    if (section === 'integrations') await loadIntegrations();
    if (section === 'settings') await loadSettings();
  }

  function requestAccountPassword() {
    const password = window.prompt('Enter the account modification password:');
    return password === null ? null : password;
  }

  $('loginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    showMessage(loginMessage);
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      const response = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: form.get('username'),
          password: form.get('password')
        })
      });
      const data = await response.json();
      if (!response.ok || !data.ok) throw new Error(data.reason || 'Sign in failed.');
      token = data.token;
      admin = data.admin;
      sessionStorage.setItem('bingo_admin_token', token);
      formElement.reset();
      showDashboard();
    } catch (error) {
      showMessage(loginMessage, error.message);
    }
  });

  $('logoutBtn').addEventListener('click', async () => {
    try {
      await api('/api/admin/logout', { method: 'POST', body: {} });
    } catch (error) {
      showError(error);
    } finally {
      clearSession();
    }
  });

  document.querySelectorAll('.admin-tab').forEach((button) => {
    button.addEventListener('click', () => {
      document.querySelectorAll('.admin-tab').forEach((tab) => tab.classList.toggle('active', tab === button));
      document.querySelectorAll('.admin-section').forEach((section) => section.classList.add('hidden'));
      const selected = button.dataset.section;
      $(`section-${selected}`).classList.remove('hidden');
      loadSection(selected).catch(showError);
    });
  });

  $('userSearch').addEventListener('input', () => {
    clearTimeout(userSearchTimer);
    userSearchTimer = setTimeout(() => loadUsers($('userSearch').value.trim()).catch(showError), 250);
  });

  $('botCreateForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      await api('/api/admin/bots', {
        method: 'POST',
        body: {
          name: form.get('name'),
          type: form.get('type'),
          balance: Number(form.get('balance')),
          enabled: form.get('enabled') === 'on'
        }
      });
      formElement.reset();
      await loadBots();
    } catch (error) { showError(error); }
  });

  $('adCreateForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const toTimestamp = (value) => value ? new Date(value).getTime() : null;
    try {
      await api('/api/admin/ads', {
        method: 'POST',
        body: {
          name: form.get('name'),
          placement: form.get('placement'),
          title: form.get('title'),
          message: form.get('message'),
          imageUrl: form.get('imageUrl'),
          actionUrl: form.get('actionUrl'),
          startsAt: toTimestamp(form.get('startsAt')),
          endsAt: toTimestamp(form.get('endsAt')),
          enabled: form.get('enabled') === 'on'
        }
      });
      formElement.reset();
      await loadAds();
    } catch (error) { showError(error); }
  });

  $('adminCreateForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      await api('/api/admin/admins', {
        method: 'POST',
        body: {
          username: form.get('username'),
          password: form.get('password'),
          role: form.get('role'),
          enabled: form.get('enabled') === 'on'
        }
      });
      formElement.reset();
      await loadAdmins();
    } catch (error) { showError(error); }
  });

  $('integrationsForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const body = {
      depositAccountName: form.get('depositAccountName'),
      depositAccountNumber: form.get('depositAccountNumber'),
      depositValidationUsername: form.get('depositValidationUsername')
    };
    if (form.get('telegramBotToken')) body.telegramBotToken = form.get('telegramBotToken');
    if (form.get('depositValidationSecret')) body.depositValidationSecret = form.get('depositValidationSecret');
    try {
      await api('/api/admin/integrations', { method: 'PUT', body });
      showMessage($('integrationsStatus'), 'System integration settings saved.');
      formElement.elements.telegramBotToken.value = '';
      formElement.elements.depositValidationSecret.value = '';
      await loadIntegrations();
    } catch (error) { showError(error); }
  });

  $('resetSystemBtn').addEventListener('click', async () => {
    const confirmation = window.prompt(
      'This will permanently reset system data and integrations. Type RESET SYSTEM to continue:',
      ''
    );
    if (confirmation !== 'RESET SYSTEM') return;
    if (!window.confirm('Confirm whole-system reset? This cannot be undone.')) return;
    try {
      const data = await api('/api/admin/system/reset', {
        method: 'POST',
        body: { confirmation }
      });
      showMessage($('resetSystemStatus'), data.message || 'System reset completed.');
      await Promise.all([loadOverview(), loadIntegrations()]);
    } catch (error) {
      showMessage($('resetSystemStatus'), error.message || 'System reset failed.');
    }
  });

  $('balanceForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!selectedUserId) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      const data = await api(`/api/admin/users/${encodeURIComponent(selectedUserId)}/balances`, {
        method: 'POST',
        body: {
          cashDelta: Number(form.get('cashDelta') || 0),
          bonusDelta: Number(form.get('bonusDelta') || 0),
          reason: String(form.get('reason') || '').trim()
        }
      });
      formElement.reset();
      await Promise.all([loadUsers($('userSearch').value.trim()), loadUser(data.user.id), loadOverview()]);
    } catch (error) {
      showError(error);
    }
  });

  $('suspendUserBtn').addEventListener('click', async () => {
    if (!selectedUserId) return;
    const suspended = $('suspendUserBtn').dataset.suspended !== 'true';
    const action = suspended ? 'suspend' : 'unsuspend';
    if (!window.confirm(`Are you sure you want to ${action} this account?`)) return;
    try {
      await api(`/api/admin/users/${encodeURIComponent(selectedUserId)}/suspension`, {
        method: 'POST',
        body: { suspended }
      });

      await Promise.all([loadUsers($('userSearch').value.trim()), loadUser(selectedUserId)]);
    } catch (error) {
      showError(error);
    }
  });

  $('deleteUserBtn').addEventListener('click', async () => {
    if (!selectedUserId) return;
    const username = $('userDetailName').textContent.split(' · ')[0];
    if (!window.confirm(`Permanently delete ${username}? This cannot be undone.`)) return;
    try {
      await api(`/api/admin/users/${encodeURIComponent(selectedUserId)}`, {
        method: 'DELETE'
      });
      selectedUserId = null;
      $('userDetail').classList.add('hidden');
      await loadUsers($('userSearch').value.trim());
      showMessage(dashboardMessage, 'User account deleted.');
    } catch (error) {
      showError(error);
    }
  });

  $('transactionType').addEventListener('change', () => loadTransactions().catch(showError));
  $('withdrawalStatus').addEventListener('change', () => loadWithdrawals().catch(showError));
  $('refreshGameBtn').addEventListener('click', () => loadGame().catch(showError));
  $('refreshAviatorBtn').addEventListener('click', () => loadAviator().catch(showError));
  $('aviatorSettingsForm').addEventListener('input', () => { aviatorSettingsDirty = true; });
  $('aviatorSettingsForm').addEventListener('submit', async event => {
    event.preventDefault();
    const fields = event.currentTarget.elements;
    const status = $('aviatorSettingsStatus');
    const button = $('saveAviatorSettings');
    button.disabled = true;
    showMessage(status);
    try {
      const data = await api('/api/admin/aviator/settings', { method: 'PUT', body: {
        enabled: fields.enabled.checked, minBet: Number(fields.minBet.value), maxBet: Number(fields.maxBet.value)
      } });
      aviatorSettingsDirty = false;
      renderAviator(data);
      showMessage(status, 'Aviator settings saved.');
    } catch (error) {
      showMessage(status, error.message);
    } finally {
      button.disabled = false;
    }
  });

  $('settingsForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const settings = Object.fromEntries(new FormData(form).entries());
    for (const field of form.querySelectorAll('input[type="checkbox"]')) {
      settings[field.name] = field.checked;
    }
    for (const field of form.querySelectorAll('input[type="number"]')) {
      settings[field.name] = Number(field.value);
    }
    const saveButton = $('saveSettingsBtn');
    saveButton.disabled = true;
    try {
      const data = await api('/api/admin/settings', { method: 'PUT', body: settings });
      for (const [key, value] of Object.entries(data.settings)) {
        const field = form.elements.namedItem(key);
        if (field) {
          if (field.type === 'checkbox') field.checked = Boolean(value);
          else field.value = value;
        }
      }
      $('settingsStatus').textContent = data.pendingGameChanges
        ? 'Settings saved. Game-rule changes will take effect next round.'
        : 'Settings saved.';
      showMessage(dashboardMessage);
    } catch (error) {
      $('settingsStatus').textContent = error.message || 'Could not save settings.';
    } finally {
      saveButton.disabled = false;
    }
  });

  $('accountNumbersForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const numbers = Object.fromEntries(new FormData(form).entries());
    const specialPassword = requestAccountPassword();
    if (specialPassword === null) return;
    try {
      await api('/api/admin/accounts/numbers', {
        method: 'POST',
        body: { ...numbers, specialPassword }
      });
      showMessage($('analyticsStatus'), 'Account numbers saved.');
      await loadAnalytics();
    } catch (error) {
      showMessage($('analyticsStatus'), error.message);
    }
  });

  $('accountTransferForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form).entries());
    const specialPassword = requestAccountPassword();
    if (specialPassword === null) return;
    try {
      await api('/api/admin/accounts/transfer', {
        method: 'POST',
        body: {
          from: values.from,
          to: values.to,
          amount: Number(values.amount),
          specialPassword
        }
      });

      showMessage($('analyticsStatus'), 'Transfer completed.');
      form.reset();
      await loadAnalytics();
    } catch (error) {
      showMessage($('analyticsStatus'), error.message);
    }
  });

  $('accountDepositForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form).entries());
    const specialPassword = requestAccountPassword();
    if (specialPassword === null) return;
    try {
      await api('/api/admin/accounts/deposit', {
        method: 'POST',
        body: {
          to: values.to,
          amount: Number(values.amount),
          externalAccountNumber: values.externalAccountNumber,
          specialPassword
        }
      });
      showMessage($('analyticsStatus'), 'External account deposit completed.');
      form.reset();
      await loadAnalytics();
    } catch (error) {
      showMessage($('analyticsStatus'), error.message);
    }
  });

  async function restoreSession() {
    if (!token) return;
    try {
      const data = await api('/api/admin/me');
      admin = data.admin;
      showDashboard();
    } catch (error) {
      clearSession();
      showMessage(loginMessage, error.message);
    }
  }

  restoreSession();
})();
