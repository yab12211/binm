// Generate the lobby's original, dependency free SVG illustrations.
const fs = require('fs');
const path = require('path');
const out = path.join(__dirname, '..', 'public', 'lobby', 'art');
fs.mkdirSync(out, { recursive: true });
const pip = (x,y,r=4) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#172441"/>`;
const dice = (x,y,angle=0) => `<g transform="translate(${x} ${y}) rotate(${angle})">
  <path d="M0 18 42 0 82 17 40 36Z" fill="url(#white)" stroke="#e5f8ff"/>
  <path d="M0 18 40 36 40 83 0 63Z" fill="url(#silver)" stroke="#b3cde0"/>
  <path d="M40 36 82 17 82 63 40 83Z" fill="url(#blue)" stroke="#8ee9ff"/>
  <g transform="translate(19 26) scale(.8 .45)">${pip(25,0,6)}</g>
  <g transform="translate(4 24) skewY(25) scale(.8 1)">${pip(10,10)}${pip(35,27)}</g>
  <g transform="translate(45 38) skewY(-24) scale(.9 1)">${pip(9,10)}${pip(28,10)}${pip(9,31)}${pip(28,31)}</g>
</g>`;
const gem = (x,y,s=1) => `<g transform="translate(${x} ${y}) scale(${s})">
  <path d="M-32-12-17-31 18-31 34-12 0 35Z" fill="url(#blue)" stroke="#a6f4ff" stroke-width="1.4"/>
  <path d="M-32-12 34-12 0 35Z" fill="#1677ce"/><path d="M-17-31-12-12 0 35 12-12 18-31" fill="none" stroke="#b2f7ff" stroke-width="1.5"/>
  <path d="M-17-31 18-31 12-12-12-12Z" fill="#90ecff"/><path d="M-32-12-17-31-12-12Z" fill="#49ccff"/>
</g>`;
const card = (x,y,a,rank,suit,color) => `<g transform="translate(${x} ${y}) rotate(${a})">
  <rect x="2" y="3" width="64" height="91" rx="7" fill="#708399"/>
  <rect width="64" height="91" rx="7" fill="url(#white)" stroke="#e6f6ff"/>
  <text x="8" y="20" font-size="17" font-family="Georgia,serif" font-weight="bold" fill="${color}">${rank}</text>
  <text x="32" y="61" text-anchor="middle" font-size="33" font-family="Georgia,serif" fill="${color}">${suit}</text>
  <text x="56" y="83" text-anchor="end" font-size="15" fill="${color}">${rank}</text>
</g>`;
const chip = (x,y,c) => `<g transform="translate(${x} ${y})">
  <ellipse cy="5" rx="29" ry="12" fill="#151327"/><ellipse rx="29" ry="12" fill="${c}" stroke="#e4ccff" stroke-width="2" stroke-dasharray="5 4"/>
  <ellipse rx="17" ry="7" fill="#312451" stroke="#e4ccff" stroke-width="1.5"/>
</g>`;
const art = {
  crash: `<g transform="translate(184 116) rotate(-15) scale(1.1)">
    <path d="M-95 0-114-38-99-38-69-8 24-17 79-8 92 3 75 13-12 16-95 5Z" fill="url(#red)" stroke="#ffb8a7" stroke-width="2"/>
    <path d="M-22-8 0-53 24-55 7-10Z" fill="url(#red)"/>
    <path d="M-25-4 10 4-19 49-53 54Z" fill="url(#red)" stroke="#ff8c80"/>
    <path d="M-85 0 68 0" stroke="#ffd477" stroke-width="3"/>
    <path d="M-15-15Q2-35 28-18L36-11 0-10Z" fill="url(#blue)" stroke="#b8f4ff" stroke-width="2"/>
    <ellipse cx="91" cy="2" rx="3" ry="25" fill="#c2efff" opacity=".7"/>
  </g>`,
  bingo: [ ['B',83,119,'#4acbff'],['I',128,90,'#ffb948'],['N',178,124,'#bb74ff'],['G',224,85,'#ff6687'],['O',263,132,'#55df9c'] ]
    .map(([t,x,y,c])=>`<g transform="translate(${x} ${y})"><circle r="29" fill="${c}" stroke="#fff" stroke-opacity=".45"/>
      <circle r="29" fill="url(#shine)"/><circle r="16" fill="#f5f5ff" opacity=".92"/>
      <text y="7" text-anchor="middle" font-size="21" font-weight="800" font-family="Arial" fill="#253251">${t}</text></g>`).join(''),
  slots: `<g transform="translate(91 41) rotate(-6 90 70)">
    <path d="M10 20 27 5H151L169 21V116L153 131H15L3 115Z" fill="url(#gold)" stroke="#ffe4a1" stroke-width="2"/>
    <rect x="10" y="23" width="146" height="88" rx="13" fill="#411b45" stroke="#ffb768" stroke-width="3"/>
    ${[0,1,2].map(i=>`<rect x="${18+i*45}" y="34" width="40" height="62" rx="6" fill="url(#white)"/>
      <text x="${38+i*45}" y="79" text-anchor="middle" font-family="Georgia" font-weight="bold" font-size="39" fill="#d72852">7</text>`).join('')}
    <path d="M169 44 187 30V73" fill="none" stroke="url(#gold)" stroke-width="7"/><circle cx="187" cy="27" r="10" fill="url(#red)"/>
    <path d="M25 118H140" stroke="#fff3ac" stroke-width="3" stroke-linecap="round"/>
  </g>`,
  dice: dice(91,56,-12)+dice(168,83,13),
  roulette: `<g transform="translate(180 108) rotate(-11)">
    <ellipse cy="18" rx="112" ry="50" fill="url(#gold)"/>
    <ellipse rx="112" ry="50" fill="url(#gold)" stroke="#ffe69e" stroke-width="3"/>
    <ellipse rx="97" ry="42" fill="#271730"/>
    ${Array.from({length:24},(_,i)=>{const a=i*Math.PI/12,b=(i+1)*Math.PI/12;
      return `<path d="M0 0 ${97*Math.cos(a)} ${42*Math.sin(a)} A97 42 0 0 1 ${97*Math.cos(b)} ${42*Math.sin(b)}Z" fill="${i%2?'#231a30':'#d32b48'}" stroke="#e5ae62" stroke-width="1"/>`;}).join('')}
    <ellipse rx="54" ry="23" fill="url(#gold)"/><path d="M-39 1 0-13 39 1 0 13Z" fill="#e3aa4a"/>
    <ellipse cy="-5" rx="11" ry="7" fill="url(#white)"/><circle cx="75" cy="-21" r="5" fill="#fff"/>
  </g>`,
  mines: `<g transform="translate(190 123)">
    <circle cx="-43" cy="-15" r="38" fill="url(#dark)" stroke="#a998e8" stroke-width="2"/>
    <path d="M-43-52Q-51-69-30-76" fill="none" stroke="#e6bf82" stroke-width="5"/>
    <path d="m-30-76 4-12 4 10 11-2-8 7 5 8-11-5Z" fill="#ffd36d"/>
    ${gem(17,10,1.2)}${gem(64,24,.68)}
  </g>`,
  plinko: `<g transform="translate(180 115) rotate(-8)">
    <rect x="-96" y="-75" width="192" height="151" rx="16" fill="url(#dark)" stroke="#7c6cd1" stroke-width="3"/>
    ${Array.from({length:5},(_,r)=>Array.from({length:r+3},(_,c)=>`<circle cx="${(c-(r+2)/2)*27}" cy="${-48+r*23}" r="4" fill="url(#white)"/>`).join('')).join('')}
    <circle cx="21" cy="-13" r="13" fill="url(#gold)" stroke="#ffe798" stroke-width="2"/>
    <path d="M-76 58h152" stroke="#b88bff" stroke-width="5" stroke-dasharray="12 6"/>
  </g>`,
  limbo: `<g transform="translate(180 117) rotate(-22)">
    <ellipse rx="89" ry="39" fill="none" stroke="#ffb75d" stroke-width="9"/>
    <ellipse rx="63" ry="27" fill="none" stroke="#f86d9c" stroke-width="6"/>
    <path d="M-103 9-36-10 58-13 98 0 62 17-33 20Z" fill="url(#red)" stroke="#ffbaa0" stroke-width="2"/>
    <path d="M-96 3-73-21-53-12-62 6Z" fill="url(#gold)"/>
    <path d="M-29-8 0-34 22-31 9-8Z" fill="url(#gold)"/>
    <ellipse cx="45" cy="-4" rx="16" ry="7" fill="url(#blue)"/>
  </g>`,
  blackjack: card(105,53,-15,'A','♠','#26324d')+card(166,51,13,'K','♥','#c42048')+chip(236,169,'#a267ed'),
  baccarat: card(104,53,-11,'9','♦','#c42048')+card(163,54,12,'8','♣','#26324d')+chip(236,169,'#df4e72'),
  keno: `<g transform="translate(105 39) rotate(-7 75 70)">
    <rect width="152" height="143" rx="13" fill="url(#dark)" stroke="#9b8af0" stroke-width="3"/>
    ${Array.from({length:25},(_,i)=>`<rect x="${12+i%5*27}" y="${12+Math.floor(i/5)*24}" width="21" height="18" rx="4" fill="${[2,6,13,18,22].includes(i)?'url(#gold)':'#3b3a6d'}"/>`).join('')}
  </g>`,
  tower: `<g transform="translate(180 178)">
    ${[0,1,2,3].map(i=>`<g transform="translate(0 ${-i*34})">
      <path d="M-79 0 0-23 79 0 0 24Z" fill="url(#blue)" stroke="#a6eaff" stroke-width="1.5"/>
      <path d="M-79 0 0 24 0 38-79 14Z" fill="#2268b5"/>
      <path d="M0 24 79 0 79 14 0 38Z" fill="#154880"/>
    </g>`).join('')}${gem(0,-123,.55)}
  </g>`
};
const palettes = {
  crash:['#102d5b','#0c142e','#1e82db'], bingo:['#292255','#11172c','#8b59dd'],
  slots:['#512047','#21142d','#db4a85'], dice:['#16466a','#101e38','#26a6e4'],
  roulette:['#453344','#1d162b','#c88842'], mines:['#352466','#161b3c','#895be8'],
  plinko:['#163c65','#111d3c','#4788ef'], limbo:['#48213e','#23162e','#ee6b87'],
  blackjack:['#123e45','#142a33','#36ae9a'], baccarat:['#45223b','#22182a','#c75283'],
  keno:['#302758','#1b193a','#795ce8'], tower:['#153957','#132239','#39a5db']
};
for (const [id, shapes] of Object.entries(art)) {
  const [a,b,c] = palettes[id];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 225">
  <defs>
    <linearGradient id="bg" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>
    <radialGradient id="halo"><stop stop-color="${c}" stop-opacity=".85"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>
    <linearGradient id="white" x2=".7" y2="1"><stop stop-color="#fff"/><stop offset=".55" stop-color="#e2f3ff"/><stop offset="1" stop-color="#a3b8d4"/></linearGradient>
    <linearGradient id="silver" x2=".8" y2="1"><stop stop-color="#d0e7fa"/><stop offset="1" stop-color="#6e89af"/></linearGradient>
    <linearGradient id="blue" x2=".8" y2="1"><stop stop-color="#c7ffff"/><stop offset=".26" stop-color="#43d6ff"/><stop offset=".63" stop-color="#197cce"/><stop offset="1" stop-color="#203f91"/></linearGradient>
    <linearGradient id="red" x2=".8" y2="1"><stop stop-color="#ffd09e"/><stop offset=".25" stop-color="#ff7774"/><stop offset=".58" stop-color="#e32950"/><stop offset="1" stop-color="#781638"/></linearGradient>
    <linearGradient id="gold" x2=".7" y2="1"><stop stop-color="#fff1af"/><stop offset=".3" stop-color="#f8c75d"/><stop offset=".65" stop-color="#bd7630"/><stop offset="1" stop-color="#764628"/></linearGradient>
    <linearGradient id="dark" x2=".8" y2="1"><stop stop-color="#65628f"/><stop offset=".4" stop-color="#38345e"/><stop offset="1" stop-color="#201c3b"/></linearGradient>
    <radialGradient id="shine" cx=".32" cy=".2" r=".8"><stop stop-color="#fff" stop-opacity=".6"/><stop offset=".35" stop-color="#fff" stop-opacity=".1"/><stop offset="1" stop-color="#15203d" stop-opacity=".5"/></radialGradient>
    <pattern id="grid" width="24" height="24" patternUnits="userSpaceOnUse" patternTransform="rotate(30)"><path d="M0 0H24V24" fill="none" stroke="#fff" stroke-opacity=".09"/></pattern>
    <filter id="shadow" x="-30%" y="-30%" width="160%" height="180%"><feGaussianBlur stdDeviation="8"/></filter>
  </defs>
  <path d="M0 0h360v225H0z" fill="url(#bg)"/><path d="M0 0h360v225H0z" fill="url(#grid)"/>
  <ellipse cx="181" cy="100" rx="174" ry="122" fill="url(#halo)"/>
  <g fill="none" stroke="${c}" opacity=".3"><ellipse cx="180" cy="113" rx="142" ry="79" transform="rotate(-17 180 113)"/>
  <ellipse cx="180" cy="113" rx="160" ry="93" transform="rotate(-17 180 113)"/></g>
  <ellipse cx="181" cy="185" rx="100" ry="13" fill="#080d24" opacity=".65" filter="url(#shadow)"/>
  ${shapes}
  <g fill="#d5f7ff" opacity=".7"><circle cx="39" cy="44" r="1.5"/><circle cx="313" cy="64" r="2"/>
  <circle cx="294" cy="169" r="1.4"/><path d="m53 153 2-5 2 5-2 5Z"/></g>
  </svg>`;
  fs.writeFileSync(path.join(out,id+'.svg'),svg);
}
