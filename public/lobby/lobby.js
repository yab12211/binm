(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const categories = ['All Games','Crash','Slots','Live Casino','Dice & Others','Originals'];
  const games = [
    {id:'crash',name:'Aviator',type:'Crash',tags:['Crash','Originals'],badge:'Featured',url:'/crash/',description:'Follow the flight and cash out before the crash.'},
    {id:'bingo',name:'Bingo 75',type:'Live Casino',tags:['Live Casino','Originals'],badge:'Live',url:'/bingo/',description:'Join a live multiplayer game of 75 ball Bingo.'},
    {id:'slots',name:'Neon Slots',type:'Slots',tags:['Slots'],description:'A colorful reel game.'},
    {id:'dice',name:'Dice',type:'Dice & Others',tags:['Dice & Others','Originals'],description:'A classic dice game.'},
    {id:'roulette',name:'Roulette',type:'Live Casino',tags:['Live Casino'],description:'A classic roulette wheel.'},
    {id:'mines',name:'Mines',type:'Dice & Others',tags:['Dice & Others','Originals'],description:'Explore a grid of hidden gems.'},
    {id:'plinko',name:'Plinko',type:'Dice & Others',tags:['Dice & Others','Originals'],description:'Drop a ball through a board of pegs.'},
    {id:'limbo',name:'Limbo',type:'Crash',tags:['Crash','Originals'],description:'Choose a target multiplier.'},
    {id:'blackjack',name:'Blackjack',type:'Live Casino',tags:['Live Casino'],description:'A table card game.'},
    {id:'baccarat',name:'Baccarat',type:'Live Casino',tags:['Live Casino'],description:'A classic card table game.'},
    {id:'keno',name:'Keno',type:'Dice & Others',tags:['Dice & Others'],description:'Pick numbers on a grid.'},
    {id:'tower',name:'Tower',type:'Dice & Others',tags:['Dice & Others','Originals'],description:'Climb a tower of choices.'}
  ];
  const byId = new Map(games.map(g => [g.id,g]));
  const read = (key,fallback) => {try {return JSON.parse(localStorage.getItem(key)) ?? fallback;} catch {return fallback;}};
  const write = (key,value) => {try {localStorage.setItem(key,JSON.stringify(value));} catch {}};
  const sessionRead = () => {try {return sessionStorage.getItem('bingo_auth_token') || '';} catch {return '';}};
  const sessionWrite = value => {try {
    if(value) sessionStorage.setItem('bingo_auth_token',value);
    else sessionStorage.removeItem('bingo_auth_token');
  } catch {}};
  const icon = name => {
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('class','icon');svg.setAttribute('aria-hidden','true');
    const use=document.createElementNS(svg.namespaceURI,'use');use.setAttribute('href','#i-'+name);svg.append(use);return svg;
  };
  let token=sessionRead(), user=null, config={}, selected=read('skyline.category','All Games');
  let recent=[], lastWins='', loading=false;
  if(!categories.includes(selected)) selected='All Games';
  const web=window.Telegram?.WebApp;
  function applyTheme() {
    const theme=web?.themeParams || {};
    const valid=c=>typeof c==='string' && /^#[\da-f]{6}$/i.test(c);
    const dark=c=>valid(c) && (parseInt(c.slice(1,3),16)*.299+parseInt(c.slice(3,5),16)*.587+parseInt(c.slice(5,7),16)*.114)<90;
    const root=document.documentElement;
    if(dark(theme.secondary_bg_color)) root.style.setProperty('--tg-tint',theme.secondary_bg_color);
    if(valid(theme.button_color)) root.style.setProperty('--accent','color-mix(in srgb, '+theme.button_color+' 35%, #50dfff)');
    root.classList.toggle('reduce-motion',Boolean(read('skyline.reduceMotion',false)));
  }
  applyTheme();
  try {web?.ready();web?.expand();web?.onEvent?.('themeChanged',applyTheme);} catch {}
  async function loadConfig() {
    try {
      const response=await fetch('/api/lobby/config');
      if(response.ok) config=await response.json();
    } catch {}
    const link=$('openTelegram');
    link.href=/^[A-Za-z0-9_]{5,32}$/.test(config.botUsername||'') ?
      'https://t.me/'+config.botUsername : 'https://telegram.org/';
  }
  function showGate(title,message,open=false) {
    $('lobby').hidden=true;$('gate').hidden=false;
    $('gateTitle').textContent=title;$('gateMessage').textContent=message;
    $('openTelegram').hidden=!open;$('retry').hidden=false;
  }
  async function connect(retried=false) {
    if(loading) return;
    loading=true;$('retry').disabled=true;
    $('gateTitle').textContent='Opening Skyline';$('gateMessage').textContent='Connecting to your Telegram session…';
    $('retry').hidden=true;$('openTelegram').hidden=true;
    try {
      if(!token && web?.initData) {
        const response=await fetch('/api/auth/telegram-webapp',{method:'POST',
          headers:{'Content-Type':'application/json'},body:JSON.stringify({initData:web.initData})});
        const data=await response.json();
        if(!response.ok || !data.ok) throw new Error(data.reason || 'Please register with the Telegram bot first.');
        token=data.token;sessionWrite(token);
      }
      if(!token) {
        await loadConfig();
        showGate('Please open this app from Telegram','Open the game bot in Telegram and tap Lobby to continue.',true);
        return;
      }
      const response=await fetch('/api/lobby/state',{headers:{Authorization:'Bearer '+token}});
      if(response.status===401) {
        token='';sessionWrite('');
        if(web?.initData && !retried) {
          loading=false;return await connect(true);
        }
        await loadConfig();showGate('Please open this app from Telegram','Reopen the lobby from your game bot.',true);return;
      }
      const data=await response.json();
      if(!response.ok || !data.ok) throw new Error(data.reason || 'Could not load the lobby.');
      user=data.user;
      await loadConfig();
      recent=read('skyline.recent.'+user.id,[]);
      if(!Array.isArray(recent)) recent=[];
      updateAccount(data);renderCategories();renderGames();renderRecent();
      $('gate').hidden=true;$('lobby').hidden=false;
    } catch(error) {
      await loadConfig();
      showGate('Unable to open lobby',error.message || 'Check your connection and try again.',!web?.initData);
    } finally {loading=false;$('retry').disabled=false;}
  }
  function updateAccount(data) {
    user=data.user;
    $('balance').textContent=Number(user.balance).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
    $('username').textContent=user.username || 'Player';
    const display=web?.initDataUnsafe?.user;
    const name=display?.first_name || user.username || 'S';
    $('initials').textContent=String(name).slice(0,2).toUpperCase();
    if(display?.photo_url && /^https:\/\//i.test(display.photo_url) && !$('avatarImage').src) {
      const img=$('avatarImage');
      img.onload=()=>{img.hidden=false;};img.onerror=()=>{img.hidden=true;};img.src=display.photo_url;
    }
    renderWins(Array.isArray(data.bigWins)?data.bigWins:[]);
  }
  function renderCategories() {
    $('categories').replaceChildren();
    categories.forEach(category=>{
      const button=document.createElement('button');button.className='category';button.textContent=category;
      button.setAttribute('aria-pressed',String(selected===category));
      button.onclick=()=>{
        selected=category;write('skyline.category',selected);
        $('categories').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
        renderGames();
      };
      $('categories').append(button);
    });
  }
  function remember(game) {
    if(!user || !game.url) return;
    recent=[game.id,...recent.filter(id=>id!==game.id)].slice(0,8);
    write('skyline.recent.'+user.id,recent);
  }
  function card(game) {
    const el=document.createElement(game.url?'a':'button');el.className='game-card';
    if(game.url){el.href=game.url;el.addEventListener('click',()=>remember(game));}
    else {el.type='button';el.onclick=()=>showInfo('game',game);}
    el.setAttribute('aria-label',game.name+(game.url?' · Open game':' · Coming soon'));
    const cover=document.createElement('div');cover.className='cover';
    const image=document.createElement('img');image.src='/lobby/art/'+game.id+'.svg';image.alt='';image.loading='lazy';image.decoding='async';
    const badge=document.createElement('span');badge.className='badge '+(game.id==='crash'?'hot':game.id==='bingo'?'live':'soon');
    badge.textContent=game.badge||'Coming soon';
    const overlay=document.createElement('div');overlay.className='play-overlay';
    const circle=document.createElement('span');circle.append(icon('play'));overlay.append(circle);
    cover.append(image,badge,overlay);
    const title=document.createElement('span');title.className='card-name';title.textContent=game.name;
    const type=document.createElement('span');type.className='card-type';type.textContent=game.type;
    el.append(cover,title,type);return el;
  }
  function renderGames() {
    const query=$('search').value.trim().toLowerCase();
    const filtered=games.filter(g=>(selected==='All Games'||g.tags.includes(selected)) &&
      (!query || (g.name+' '+g.type+' '+g.tags.join(' ')).toLowerCase().includes(query)));
    $('gameGrid').replaceChildren(...filtered.map(card));
    $('empty').hidden=filtered.length>0;
  }
  function renderRecent() {
    const items=recent.map(id=>byId.get(id)).filter(g=>g?.url);
    $('recent').replaceChildren();
    if(items.length) $('recent').append(...items.map(card));
    else {const p=document.createElement('p');p.className='empty-row';p.textContent='Games you open will appear here.';$('recent').append(p);}
  }
  function renderWins(wins) {
    const key=JSON.stringify(wins);
    if(key===lastWins) return;lastWins=key;
    $('wins').replaceChildren();
    if(!wins.length) {
      const p=document.createElement('p');p.className='empty-row';p.textContent='High multiplier cashouts will appear here.';$('wins').append(p);return;
    }
    wins.slice(0,12).forEach(w=>{
      const item=document.createElement('div');item.className='win-card';
      const title=document.createElement('strong');title.textContent=Number(w.multiplier).toFixed(2)+'x';
      const sub=document.createElement('small');sub.textContent=(w.player||'Player')+' · Aviator';
      item.append(title,sub);$('wins').append(item);
    });
  }
  function showInfo(kind,game) {
    const body=$('dialogBody');body.replaceChildren();
    const titles={support:'Support',terms:'Terms',responsible:'Responsible gaming',settings:'Display settings'};
    $('dialogTitle').textContent=kind==='game'?game.name:titles[kind]||'Information';
    function paragraph(text){const p=document.createElement('p');p.textContent=text;body.append(p);}
    function external(text,url){
      const a=document.createElement('a');a.textContent=text;a.href=url;a.target='_blank';a.rel='noopener noreferrer';body.append(a);
    }
    if(kind==='game') paragraph(game.description+' This game is coming soon.');
    if(kind==='support') {
      const text=config.supportContact||'Contact your game bot for help.';paragraph(text);
      const handle=text.match(/@([A-Za-z0-9_]{5,32})/);
      if(handle) external('Open support chat','https://t.me/'+handle[1]);
    }
    if(kind==='terms') {
      if(config.termsUrl) external('Read the terms',config.termsUrl);
      else paragraph('Terms have not been published in this lobby. Contact support for the operator’s terms.');
    }
    if(kind==='responsible') {
      paragraph('Set a spending and time limit before playing. Take breaks and stop if playing no longer feels enjoyable.');
      if(config.responsibleUrl) external('Responsible gaming resources',config.responsibleUrl);
    }
    if(kind==='settings') {
      const label=document.createElement('label'),box=document.createElement('input');
      box.type='checkbox';box.checked=Boolean(read('skyline.reduceMotion',false));
      box.onchange=()=>{write('skyline.reduceMotion',box.checked);applyTheme();};
      label.append(box,document.createTextNode(' Reduce animations'));body.append(label);
    }
    if(!$('infoDialog').open) $('infoDialog').showModal();
  }
  $('heroPlay').onclick=()=>{const game=byId.get('crash');remember(game);location.assign(game.url);};
  $('search').addEventListener('input',renderGames);
  $('clearSearch').onclick=()=>{$('search').value='';selected='All Games';write('skyline.category',selected);renderCategories();renderGames();};
  $('menuButton').onclick=()=>{
    const menu=$('menu');menu.hidden=!menu.hidden;$('menuButton').setAttribute('aria-expanded',String(!menu.hidden));
  };
  function closeMenu() {$('menu').hidden=true;$('menuButton').setAttribute('aria-expanded','false');}
  document.addEventListener('click',e=>{
    const info=e.target.closest('[data-info]');
    if(info){closeMenu();showInfo(info.dataset.info);}
    if(!e.target.closest('.profile-bar')) closeMenu();
  });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape') closeMenu();
    if(e.key==='/' && !['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName) && !$('lobby').hidden && !$('infoDialog').open && !$('walletDialog').open){
      e.preventDefault();$('search').focus();
    }
  });
  $('closeDialog').onclick=()=>$('infoDialog').close();
  $('retry').onclick=()=>connect();
  $('openTelegram').addEventListener('click',e=>{
    if(web?.openTelegramLink && $('openTelegram').href.startsWith('https://t.me/')){
      e.preventDefault();web.openTelegramLink($('openTelegram').href);
    }
  });
  async function refresh() {
    if(!user || !token || document.hidden || $('lobby').hidden) return;
    try {
      const response=await fetch('/api/lobby/state',{headers:{Authorization:'Bearer '+token}});
      if(response.status===401){token='';sessionWrite('');user=null;connect();return;}
      const data=await response.json();if(response.ok && data.ok) updateAccount(data);
    } catch {}
  }
  window.addEventListener('pageshow',()=>{if(user){renderRecent();refresh();}});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden) refresh();});
  setInterval(refresh,30000);
  connect();
})();
