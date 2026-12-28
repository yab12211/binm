(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const dialog = $('walletDialog');
  const views = ['walletLoading', 'walletOverview', 'depositForm', 'withdrawForm', 'withdrawReview', 'walletResult'];
  const titles = {overview:'Wallet', deposit:'Deposit', withdraw:'Withdraw', review:'Review withdrawal', result:'Request status'};
  let config = {}, balance = 0, generation = 0, busy = false, draft = null, closeTimer;
  const money = value => Number(value).toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2}) + ' ETB';
  const token = () => { try { return sessionStorage.getItem('bingo_auth_token') || ''; } catch { return ''; } };
  async function request(url, body) {
    const headers = {Authorization:'Bearer ' + token()};
    if (body) headers['Content-Type'] = 'application/json';
    const response = await fetch(url, {method:body ? 'POST' : 'GET', headers,
      ...(body ? {body:JSON.stringify(body)} : {})});
    const data = await response.json();
    if (!response.ok || !data.ok) {
      const error = new Error(data.reason || 'The request could not be completed.');
      error.responseReceived = response.status < 500;
      throw error;
    }
    return data;
  }
  function error(message = '') {
    $('walletError').textContent = message;
    $('walletError').hidden = !message;
  }
  function show(view) {
    clearTimeout(closeTimer);
    const ids = {overview:'walletOverview', deposit:'depositForm', withdraw:'withdrawForm',
      review:'withdrawReview', result:'walletResult', loading:'walletLoading'};
    views.forEach(id => { $(id).hidden = id !== ids[view]; });
    $('walletTitle').textContent = titles[view] || 'Wallet';
    error();
  }
  function updateBalance(value) {
    balance = Number(value) || 0;
    $('overviewBalance').textContent = money(balance);
    $('withdrawBalance').textContent = money(balance);
    $('balance').textContent = balance.toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2});
  }
  function destinationChanged() {
    const crypto = $('destinationType').value === 'crypto';
    $('networkField').hidden = !crypto;
    $('walletNetwork').required = crypto;
    $('walletDestination').placeholder = crypto ? 'Crypto wallet address' : 'Telegram wallet destination';
  }
  async function history(ticket) {
    const list = $('walletRequestList');
    list.textContent = 'Loading recent requests…';
    try {
      const data = await request('/api/transactions');
      if (ticket !== generation || !dialog.open) return;
      const rows = (data.transactions || []).filter(tx => ['DEPOSIT_REQUEST','WITHDRAW'].includes(tx.type)).slice(0, 6);
      list.replaceChildren();
      if (!rows.length) { list.textContent = 'No recent wallet requests.'; return; }
      rows.forEach(tx => {
        const row = document.createElement('div');
        row.className = 'wallet-history-row';
        const name = document.createElement('span');
        name.textContent = tx.type === 'WITHDRAW' ? 'Withdrawal' : 'Deposit request';
        const detail = document.createElement('strong');
        detail.textContent = money(Math.abs(Number(tx.amount))) + ' · ' + (tx.status || 'Pending');
        row.append(name, detail);
        list.append(row);
      });
    } catch {
      if (ticket === generation) list.textContent = 'Recent requests are unavailable.';
    }
  }
  function openView(view, ticket) {
    show(view);
    if (view === 'overview') history(ticket);
    if (view === 'deposit') {
      $('depositForm').reset();
      $('depositAmount').min = String(Math.max(.01, Number(config.minDeposit) || .01));
      $('depositAmount').max = String(config.maxDepositRequest || 100000);
    }
    if (view === 'withdraw') {
      $('withdrawForm').reset();
      $('withdrawAmount').min = String(Math.max(.01, Number(config.minWithdraw) || .01));
      $('withdrawAmount').max = String(balance);
      destinationChanged();
    }
  }
  async function open(view) {
    if (busy || !titles[view]) return;
    const ticket = ++generation;
    $('menu').hidden = true;
    $('menuButton').setAttribute('aria-expanded', 'false');
    if (!dialog.open) dialog.showModal();
    show('loading');
    try {
      const [settings, state] = await Promise.all([request('/api/lobby/config'), request('/api/lobby/state')]);
      if (ticket !== generation || !dialog.open) return;
      config = settings;
      updateBalance(state.user.balance);
      openView(view, ticket);
    } catch (err) {
      if (ticket !== generation || !dialog.open) return;
      show('overview');
      error(err.message || 'Could not load your wallet. Close and try again.');
    }
  }
  function close() {
    if (busy) return;
    dialog.close();
  }
  dialog.addEventListener('close', () => { ++generation; clearTimeout(closeTimer); draft = null; });
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  $('walletClose').onclick = close;
  document.addEventListener('click', event => {
    const trigger = event.target.closest('[data-wallet]');
    if (trigger) open(trigger.dataset.wallet);
    const quick = event.target.closest('[data-amount]');
    if (quick && dialog.open) {
      $('depositAmount').value = quick.dataset.amount === 'max' ? String(config.maxDepositRequest || 100000) : quick.dataset.amount;
    }
  });
  function setBusy(value, button) {
    busy = value;
    dialog.setAttribute('aria-busy', String(value));
    button.disabled = value;
    $('walletClose').disabled = value;
  }
  function result(message) {
    show('result');
    $('resultTitle').textContent = 'Request pending';
    $('resultText').textContent = message;
    closeTimer = setTimeout(returnToLobby, 6000);
  }
  function returnToLobby() {
    close();
    $('catalog').scrollIntoView({behavior:document.documentElement.classList.contains('reduce-motion') ? 'auto' : 'smooth', block:'start'});
  }
  $('walletDone').onclick = returnToLobby;
  function submitError(err) {
    error(err.responseReceived ? err.message :
      'The outcome could not be confirmed. Check Recent wallet requests in your wallet before trying again.');
  }
  $('depositForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const button = event.currentTarget.querySelector('[type=submit]');
    const amount = Number($('depositAmount').value);
    const method = new FormData(event.currentTarget).get('method');
    error(); setBusy(true, button);
    try {
      const data = await request('/api/lobby/deposit', {amount, method});
      result('Deposit request ' + data.id + ' is pending. No payment has been collected.');
    } catch (err) { submitError(err); }
    finally { setBusy(false, button); }
  });
  $('destinationType').onchange = destinationChanged;
  $('withdrawForm').addEventListener('submit', event => {
    event.preventDefault();
    const amount = Number($('withdrawAmount').value);
    const destinationType = $('destinationType').value;
    const destination = $('walletDestination').value.trim();
    const network = $('walletNetwork').value.trim();
    if (amount > balance || destination.length < 3 || (destinationType === 'crypto' && network.length < 2)) {
      error('Check your available balance and destination details.'); return;
    }
    draft = {amount, destinationType, destination, network};
    $('reviewAmount').textContent = money(amount);
    $('reviewType').textContent = destinationType === 'telegram' ? 'Telegram Wallet' : 'Crypto · ' + network;
    $('reviewAddress').textContent = destination;
    show('review');
  });
  $('reviewBack').onclick = () => show('withdraw');
  $('confirmWithdraw').onclick = async () => {
    if (busy || !draft) return;
    const button = $('confirmWithdraw');
    error(); setBusy(true, button);
    try {
      const data = await request('/api/lobby/withdraw', draft);
      updateBalance(data.balance);
      draft = null;
      result('Your withdrawal has been submitted for review.');
    } catch (err) { submitError(err); }
    finally { setBusy(false, button); }
  };
})();
