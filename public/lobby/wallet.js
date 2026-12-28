(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const dialog = $('walletDialog');
  const views = ['walletLoading', 'walletOverview', 'depositForm', 'depositProcessing', 'withdrawForm', 'withdrawReview', 'walletResult'];
  const titles = {overview:'Wallet', deposit:'Deposit', withdraw:'Withdraw', review:'Review withdrawal', result:'Request status'};
  let config = {}, balance = 0, generation = 0, busy = false, draft = null, closeTimer;
  let depositPending = false, depositOutcome = null;
  const money = value => Number(value).toLocaleString('en-US', {minimumFractionDigits:2, maximumFractionDigits:2}) + ' ETB';
  const token = () => { try { return sessionStorage.getItem('bingo_auth_token') || ''; } catch { return ''; } };
  async function request(url, body) {
    const headers = {Authorization:'Bearer ' + token()};
    const multipart = body instanceof FormData;
    if (body && !multipart) headers['Content-Type'] = 'application/json';
    const response = await fetch(url, {method:body ? 'POST' : 'GET', headers,
      ...(body ? {body:multipart ? body : JSON.stringify(body)} : {})});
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
      review:'withdrawReview', result:'walletResult', loading:'walletLoading', processing:'depositProcessing'};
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
  async function history(ticket) {
    const list = $('walletRequestList');
    list.textContent = 'Loading recent requests…';
    try {
      const data = await request('/api/transactions');
      if (ticket !== generation || !dialog.open) return;
      const rows = (data.transactions || []).filter(tx => ['DEPOSIT','DEPOSIT_REQUEST','WITHDRAW'].includes(tx.type)).slice(0, 6);
      list.replaceChildren();
      if (!rows.length) { list.textContent = 'No recent wallet requests.'; return; }
      rows.forEach(tx => {
        const row = document.createElement('div');
        row.className = 'wallet-history-row';
        const name = document.createElement('span');
        name.textContent = tx.type === 'WITHDRAW' ? 'Withdrawal' : tx.type === 'DEPOSIT' ? 'Deposit' : 'Deposit request';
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
      if (depositPending) {
        show('processing');
        $('walletTitle').textContent = 'Deposit';
        return;
      }
      $('depositForm').reset();
      $('depositAmount').min = String(Math.max(.01, Number(config.minDeposit) || .01));
      $('depositAmount').max = '100000';
      $('lobbyDepositInstructions').textContent = String(config.depositInstructions || '').trim() ||
        'Deposit instructions are unavailable. Contact support before sending a payment.';
      if (depositOutcome) {
        const outcome = depositOutcome;
        depositOutcome = null;
        if (outcome.ok) result('Your deposit was validated and added to your balance.', 'Deposit validated');
        else submitError(outcome.error);
      }
    }
    if (view === 'withdraw') {
      $('withdrawForm').reset();
      $('withdrawAmount').min = String(Math.max(.01, Number(config.minWithdraw) || .01));
      $('withdrawAmount').max = String(balance);
    }
  }
  async function open(view) {
    if (busy || !titles[view]) return;
    const ticket = ++generation;
    $('menu').hidden = true;
    $('menuButton').setAttribute('aria-expanded', 'false');
    if (!dialog.open) dialog.showModal();
    $('walletLoading').textContent = 'Loading wallet...';
    show('loading');
    try {
      const [settings, state] = await Promise.all([request('/api/public-config'), request('/api/me')]);
      if (ticket !== generation || !dialog.open) return;
      config = settings.config || {};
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
  window.addEventListener('lobby:ready', () => {
    const url = new URL(location.href);
    if (url.searchParams.get('wallet') !== 'overview') return;
    url.searchParams.delete('wallet');
    window.history.replaceState(null, '', url);
    open('overview');
  });
  dialog.addEventListener('close', () => { ++generation; clearTimeout(closeTimer); draft = null; });
  dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
  $('walletClose').onclick = close;
  document.addEventListener('click', event => {
    const trigger = event.target.closest('[data-wallet]');
    if (trigger) open(trigger.dataset.wallet);
    const quick = event.target.closest('[data-amount]');
    if (quick && dialog.open) {
      $('depositAmount').value = quick.dataset.amount === 'max' ? '100000' : quick.dataset.amount;
    }
  });
  function setBusy(value, button) {
    busy = value;
    dialog.setAttribute('aria-busy', String(value));
    button.disabled = value;
    $('walletClose').disabled = value;
  }
  function result(message, title = 'Request pending') {
    show('result');
    $('resultTitle').textContent = title;
    $('resultText').textContent = message;
    closeTimer = setTimeout(returnToLobby, 6000);
  }
  function returnToLobby() {
    close();
    $('catalog').scrollIntoView({behavior:document.documentElement.classList.contains('reduce-motion') ? 'auto' : 'smooth', block:'start'});
  }
  $('walletDone').onclick = returnToLobby;
  $('depositProcessingOk').onclick = returnToLobby;
  function submitError(err) {
    error(err.responseReceived ? err.message :
      'The outcome could not be confirmed. Check recent transactions before submitting again.');
  }
  $('depositForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || depositPending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    data.set('amount', $('depositAmount').value);
    const file = $('depositScreenshot').files[0];
    if (!String(data.get('transactionNumber') || '').trim() && !file) {
      error('Enter a transaction number or choose a receipt screenshot.'); return;
    }
    if (file && file.size > 5 * 1024 * 1024) {
      error('Receipt screenshots must be 5 MB or smaller.'); return;
    }
    if (!file) data.delete('screenshot');
    const button = form.querySelector('[type=submit]');
    depositPending = true;
    depositOutcome = null;
    button.disabled = true;
    show('processing');
    $('walletTitle').textContent = 'Deposit';
    $('walletLoading').textContent = 'Validating deposit…';
    try {
      const response = await request('/api/deposit', data);
      updateBalance(response.balance);
      form.reset();
      if (dialog.open && !$('depositProcessing').hidden) {
        result('Your deposit was validated and added to your balance.', 'Deposit validated');
      } else depositOutcome = {ok:true};
    } catch (err) {
      if (dialog.open && !$('depositProcessing').hidden) {
        show('deposit');
        submitError(err);
      } else depositOutcome = {ok:false, error:err};
    } finally { depositPending = false; button.disabled = false; }
  });
  $('withdrawForm').addEventListener('submit', event => {
    event.preventDefault();
    const amount = Number($('withdrawAmount').value);
    const telebirrPhoneNumber = $('walletPhone').value.trim();
    const accountName = $('walletAccountName').value.trim();
    if (amount > balance || telebirrPhoneNumber.length < 3 || accountName.length < 2) {
      error('Check your available balance and Telebirr details.'); return;
    }
    draft = {amount, telebirrPhoneNumber, accountName};
    $('reviewAmount').textContent = money(amount);
    $('reviewType').textContent = accountName;
    $('reviewAddress').textContent = telebirrPhoneNumber;
    show('review');
  });
  $('reviewBack').onclick = () => show('withdraw');
  $('confirmWithdraw').onclick = async () => {
    if (busy || !draft) return;
    const button = $('confirmWithdraw');
    error(); setBusy(true, button);
    try {
      const data = await request('/api/withdraw', draft);
      updateBalance(data.balance);
      $('withdrawForm').reset();
      draft = null;
      result('Your withdrawal has been submitted for review.');
    } catch (err) { submitError(err); }
    finally { setBusy(false, button); }
  };
})();
