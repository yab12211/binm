(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.AmharicBingo = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  const ONES = [
    '',
    'አንድ',
    'ሁለት',
    'ሦስት',
    'አራት',
    'አምስት',
    'ስድስት',
    'ሰባት',
    'ስምንት',
    'ዘጠኝ'
  ];

  const ONES_PHONETIC = [
    '',
    'and',
    'hulett',
    'sost',
    'arat',
    'ammist',
    'siddist',
    'sebat',
    'simmint',
    'zetegn'
  ];

  const TEENS = [
    'አስር',
    'አስራ አንድ',
    'አስራ ሁለት',
    'አስራ ሦስት',
    'አስራ አራት',
    'አስራ አምስት',
    'አስራ ስድስት',
    'አስራ ሰባት',
    'አስራ ስምንት',
    'አስራ ዘጠኝ'
  ];

  const TEENS_PHONETIC = [
    'asir',
    'asra and',
    'asra hulett',
    'asra sost',
    'asra arat',
    'asra ammist',
    'asra siddist',
    'asra sebat',
    'asra simmint',
    'asra zetegn'
  ];

  const TENS = {
    2: 'ሀያ',
    3: 'ሰላሳ',
    4: 'አርባ',
    5: 'ሀምሳ',
    6: 'ስልሳ',
    7: 'ሰባ'
  };

  const TENS_PHONETIC = {
    2: 'haya',
    3: 'selasa',
    4: 'arba',
    5: 'hamsa',
    6: 'silsa',
    7: 'seba'
  };

  const LETTERS_AM = {
    B: 'ቢ',
    I: 'አይ',
    N: 'ኤን',
    G: 'ጂ',
    O: 'ኦ'
  };

  const LETTERS_PHONETIC = {
    B: 'Bee',
    I: 'Eye',
    N: 'En',
    G: 'Gee',
    O: 'Oh'
  };

  function getLetter(num) {
    if (num >= 1 && num <= 15) return 'B';
    if (num >= 16 && num <= 30) return 'I';
    if (num >= 31 && num <= 45) return 'N';
    if (num >= 46 && num <= 60) return 'G';
    if (num >= 61 && num <= 75) return 'O';
    throw new Error(`Invalid Bingo number: ${num}`);
  }

  function numberToAmharic(num) {
    if (!Number.isInteger(num) || num < 1 || num > 75) {
      throw new Error(`Number out of range (1-75): ${num}`);
    }
    if (num < 10) return ONES[num];
    if (num < 20) return TEENS[num - 10];
    const ten = Math.floor(num / 10);
    const one = num % 10;
    return one === 0 ? TENS[ten] : `${TENS[ten]} ${ONES[one]}`;
  }

  function numberToAmharicPhonetic(num) {
    if (!Number.isInteger(num) || num < 1 || num > 75) {
      throw new Error(`Number out of range (1-75): ${num}`);
    }
    if (num < 10) return ONES_PHONETIC[num];
    if (num < 20) return TEENS_PHONETIC[num - 10];
    const ten = Math.floor(num / 10);
    const one = num % 10;
    return one === 0 ? TENS_PHONETIC[ten] : `${TENS_PHONETIC[ten]} ${ONES_PHONETIC[one]}`;
  }

  function formatAmharicCall(num) {
    const letter = getLetter(num);
    return {
      letter,
      amharicText: `${LETTERS_AM[letter]} ${numberToAmharic(num)}`,
      amharicNumber: numberToAmharic(num),
      phoneticText: `${LETTERS_PHONETIC[letter]}, ${numberToAmharicPhonetic(num)}`
    };
  }

  const UI_TRANSLATIONS = [
    [/^WAITING$/, 'በመጠባበቅ ላይ'], [/^SELECTING$/, 'በመምረጥ ላይ'],
    [/^PLAYING$/, 'ጨዋታ ላይ'], [/^FINISHED$/, 'ተጠናቋል'],
    [/^Round$/i, 'ዙር'], [/^Phase$/i, 'የጨዋታ ሁኔታ'],
    [/^ROYAL BINGO 75$/i, 'ሮያል ቢንጎ 75'], [/^LIVE MULTIPLAYER$/i, 'የቀጥታ ብዙ ተጫዋች'],
    [/^Switch to light mode$/i, 'ወደ ብርሃን ገጽታ ቀይር'],
    [/^Switch to dark mode$/i, 'ወደ ጨለማ ገጽታ ቀይር'],
    [/^Switch language to English$/i, 'ቋንቋውን ወደ እንግሊዝኛ ቀይር'],
    [/^Switch language to Amharic$/i, 'ቋንቋውን ወደ አማርኛ ቀይር'],
    [/^Toggle sound effects$/i, 'የድምፅ ውጤቶችን ቀይር'],
    [/^Toggle voice caller$/i, 'የድምፅ ጥሪን ቀይር'],
    [/^TELEGRAM MINI APP$/i, 'የቴሌግራም ሚኒ መተግበሪያ'],
    [/^Telegram Mini App Only$/i, 'በቴሌግራም ሚኒ መተግበሪያ ብቻ'],
    [/^Open our Telegram Bot, tap Register to share your phone number, and launch the game using the Play button\.$/i, 'የቴሌግራም ቦታችንን ይክፈቱ፣ ለመመዝገብ የስልክ ቁጥርዎን ያጋሩ፣ ከዚያም በPlay ቁልፍ ጨዋታውን ይክፈቱ።'],
    [/^Connection status$/i, 'የግንኙነት ሁኔታ'],
    [/^Display and audio settings$/i, 'የማሳያ እና የድምፅ ቅንብሮች'],
    [/^Connecting via Telegram\.\.\.$/i, 'ከቴሌግራም ጋር በመገናኘት ላይ...'],
    [/^Verifying your Telegram session\.$/i, 'የቴሌግራም መለያዎን በማረጋገጥ ላይ።'],
    [/^Cash$/i, 'ገንዘብ'], [/^Bonus$/i, 'ቦነስ'], [/^Timer$/i, 'ቆጣሪ'],
    [/^Unwithdrawable registration bonus$/i, 'ሊወጣ የማይችል የምዝገባ ቦነስ'],
    [/^Available$/i, 'ይገኛል'], [/^Unavailable$/i, 'አይገኝም'],
    [/^Inspect this card's numbers before locking it in\.$/i, 'ከመምረጥዎ በፊት የካርዱን ቁጥሮች ይመልከቱ።'],
    [/^← Back$/i, '← ተመለስ'], [/^Select\s*$/i, 'ምረጥ'],
    [/^Players Ready$/i, 'ዝግጁ ተጫዋቾች'], [/^🏆 Prize$/i, '🏆 ሽልማት'],
    [/^🏆 Winner Takes \((\d+%)\)$/i, '🏆 አሸናፊው ይወስዳል ($1)'],
    [/^Choose Your Lucky Card\s*$/i, 'የዕድል ካርድዎን ይምረጡ'],
    [/^Pick any card for (.+)\. The 1-minute countdown starts once at least 2 players claim cards\.$/i, 'ማንኛውንም ካርድ በ$1 ይምረጡ። ቢያንስ 2 ተጫዋቾች ካርድ ሲይዙ የ1 ደቂቃ ቆጠራ ይጀምራል።'],
    [/^No card selected$/i, 'ካርድ አልተመረጠም'],
    [/^🎲 Quick Pick$/i, '🎲 በፍጥነት ምረጥ'], [/^Cancel$/i, 'ሰርዝ'],
    [/^Jump to Card # \(1-100\)$/i, 'ወደ ካርድ # ይሂዱ (1-100)'],
    [/^Available only$/i, 'የሚገኙትን ብቻ'], [/^(\d+) \/ (\d+) claimed$/i, '$1 / $2 ተይዘዋል'],
    [/^VALIDATED WINNER$/i, 'የተረጋገጠ አሸናፊ'], [/^Player Wins!$/i, 'ተጫዋቹ አሸነፈ!'],
    [/^Waiting\.\.\.$/i, 'በመጠባበቅ ላይ...'], [/^(\d+) \/ 75 Drawn$/i, 'ከ75 ቁጥሮች $1 ወጥተዋል'],
    [/^Your Card$/i, 'የእርስዎ ካርድ'], [/^Your Card #(\d+)$/i, 'የእርስዎ ካርድ #$1'],
    [/^Waiting for Players \((\d+) \/ (\d+) needed ready\)$/i, 'ተጫዋቾችን በመጠባበቅ ላይ ($1 / $2 ያስፈልጋሉ)'],
    [/^Pick any card for (.+) ETB\. (\d+)s countdown starts once at least (\d+) players are in\.$/i, 'ማንኛውንም ካርድ በ$1 ETB ይምረጡ። ቢያንስ $3 ተጫዋቾች ሲገቡ የ$2 ሰከንድ ቆጠራ ይጀምራል።'],
    [/^(\d+)-Second Card Selection Active$/i, 'የካርድ ምርጫ ንቁ ነው (ለ$1 ሰከንድ)'],
    [/^Click any available card to claim \((.+) ETB\) or switch before the countdown hits zero\.$/i, 'ለመያዝ የሚገኝ ካርድን ይምረጡ ($1 ETB) ወይም ቆጠራው ከማለቁ በፊት ይቀይሩ።'],
    [/^Card #(\d+) Locked In \((.+) ETB\)$/i, 'ካርድ #$1 ተይዟል ($2 ETB)'],
    [/^No card selected \((.+) ETB entry\)$/i, 'ካርድ አልተመረጠም (የመግቢያ ክፍያ $1 ETB)'],
    [/^Yours$/i, 'የእርስዎ'], [/^Free$/i, 'ነፃ'], [/^Your Current Card$/i, 'የአሁኑ ካርድዎ'],
    [/^Claimed by (.+)$/i, 'በ$1 ተይዟል'],
    [/^Insufficient Balance$/i, 'በቂ ቀሪ ሂሳብ የለም'],
    [/^This card is currently locked in for you\.$/i, 'ይህ ካርድ አሁን ለእርስዎ ተይዟል።'],
    [/^This card is already taken by another player\. Go back to pick another card\.$/i, 'ይህ ካርድ በሌላ ተጫዋች ተይዟል። ሌላ ካርድ ለመምረጥ ይመለሱ።'],
    [/^You need (.+) ETB to join \(current total: (.+) ETB\)\. Deposit via the Telegram bot to play\.$/i, 'ለመጫወት $1 ETB ያስፈልግዎታል (አሁን ያለው ጠቅላላ ሂሳብ: $2 ETB)። ለመጫወት በቴሌግራም ቦት በኩል ገንዘብ ያስገቡ።'],
    [/^Switch to this card at no extra fee and return to the waiting area\.$/i, 'ያለ ተጨማሪ ክፍያ ወደዚህ ካርድ ይቀይሩ እና ወደ መጠበቂያው ይመለሱ።'],
    [/^Select this card \((.+) ETB entry\) and return to the waiting area\.$/i, 'ይህን ካርድ ይምረጡ (የመግቢያ ክፍያ $1 ETB) እና ወደ መጠበቂያው ይመለሱ።'],
    [/^Already Selected$/i, 'አስቀድሞ ተመርጧል'], [/^Need (.+) ETB$/i, '$1 ETB ያስፈልጋል'], [/^Select This Card$/i, 'ይህን ካርድ ይምረጡ'],
    [/^BINGO READY! ⚡$/i, 'ቢንጎ ዝግጁ! ⚡'], [/^1 AWAY! 🔥$/i, 'አንድ ቁጥር ቀርቷል! 🔥'],
    [/^Auto-mark$/i, 'በራስ-ሰር ምልክት አድርግ'],
    [/^Tap numbers to daub • Pulsing tiles are already called!$/i, 'ቁጥሮችን ለማመልከት ይንኩ • የሚያበሩት ቁጥሮች ተጠርተዋል!'],
    [/^⚡ BINGO! CLAIM WIN$/i, '⚡ ቢንጎ! ድልዎን ያስመዝግቡ'],
    [/^👀 Spectating Active Round$/i, '👀 የቀጥታ ዙሩን እየተመለከቱ ነው'],
    [/^Only one round runs at a time\. Watch the live draw and pick a card for (.+) as soon as the next round opens!$/i, 'በአንድ ጊዜ አንድ ዙር ብቻ ይካሄዳል። የቀጥታ ጨዋታውን ይመልከቱ፤ ቀጣዩ ዙር ሲጀምር ካርድ በ$1 ይምረጡ!'],
    [/^Master Call Board \(1–75\)$/i, 'የተጠሩ ቁጥሮች (1–75)'], [/^Called$/i, 'ወጥቷል'], [/^Latest$/i, 'የቅርብ ጊዜ'],
    [/^Players$/i, 'ተጫዋቾች'], [/^Live Arena Feed$/i, 'የቀጥታ የጨዋታ ዜና'],
    [/^ROUND COMPLETE$/i, 'ዙሩ ተጠናቋል'], [/^No Winner This Round$/i, 'በዚህ ዙር አሸናፊ የለም'],
    [/^Entry fees refunded\.$/i, 'የመግቢያ ክፍያዎች ተመላሽ ተደርገዋል።'],
    [/^Selection$/i, 'ምርጫ'], [/^Starts In$/i, 'የሚጀምረው በ'], [/^Next Ball$/i, 'ቀጣይ ቁጥር'],
    [/^Next ball in (.+)$/i, 'ቀጣዩ ቁጥር በ$1'], [/^Final ball window$/i, 'የመጨረሻ ቁጥር ጊዜ'],
    [/^Next Round$/i, 'ቀጣይ ዙር'], [/^Next round starts in (.+) with 100 new cards\.\.\.$/i, 'ቀጣዩ ዙር በ$1 ከ100 አዳዲስ ካርዶች ጋር ይጀምራል...'],
    [/^SERVER VALIDATED WINNER$/i, 'በሰርቨር የተረጋገጠ አሸናፊ'],
    [/^🏆 (.+) Wins (.+) ETB!$/i, '🏆 $1 $2 ETB አሸንፏል!'],
    [/^BINGO VALIDATED! You won (.+) ETB!$/i, 'ቢንጎ ተረጋግጧል! $1 ETB አሸንፈዋል!'],
    [/^Round #(\d+) opened with 100 fresh Bingo cards!$/i, 'ዙር #$1 በ100 አዳዲስ የቢንጎ ካርዶች ተከፍቷል!'],
    [/^Selection closed! Drawing a ball every (.+) seconds!$/i, 'ምርጫው ተዘግቷል! በየ$1 ሰከንዱ ቁጥር ይወጣል!'],
    [/^Round #(\d+) opened! (\d+) cards ready\. Entry: (.+) ETB \(min (\d+) players\)\.$/i, 'ዙር #$1 ተከፍቷል! $2 ካርዶች ዝግጁ ናቸው። የመግቢያ ክፍያ: $3 ETB (ቢያንስ $4 ተጫዋቾች)።'],
    [/^(.+) connected\.$/i, '$1 ተገናኝቷል።'], [/^(.+) joined the lobby\.$/i, '$1 ወደ መጠበቂያው ገብቷል።'],
    [/^(.+) left, released Card #(\d+) \((.+) ETB refunded\)\.$/i, '$1 ወጥቷል፤ ካርድ #$2 ለቋል ($3 ETB ተመላሽ ተደርጓል)።'],
    [/^(.+) left\.$/i, '$1 ወጥቷል።'], [/^(.+) disconnected \(seat preserved for current round\)\.$/i, '$1 ግንኙነቱ ተቋርጧል (ቦታው ለዚህ ዙር ተጠብቋል)።'],
    [/^(.+) selected Card #(\d+) \((.+) ETB entry\)\.$/i, '$1 ካርድ #$2 መርጧል ($3 ETB የመግቢያ ክፍያ)።'],
    [/^(.+) released Card #(\d+) \((.+) ETB refunded\)\.$/i, '$1 ካርድ #$2 ለቋል ($3 ETB ተመላሽ ተደርጓል)።'],
    [/^Fewer than (\d+) players with cards\. Waiting for at least (\d+) players\.$/i, 'ካርድ ያላቸው ተጫዋቾች ከ$1 በታች ናቸው። ቢያንስ $2 ተጫዋቾችን በመጠባበቅ ላይ።'],
    [/^Round requires at least (\d+) players\. Waiting for more players\.$/i, 'ዙሩን ለመጀመር ቢያንስ $1 ተጫዋቾች ያስፈልጋሉ። ተጫዋቾችን በመጠባበቅ ላይ።'],
    [/^Round #(\d+) started! (\d+) players • Pot: (.+) ETB \(Winner: (.+) ETB, House 10%: (.+) ETB\)\.$/i, 'ዙር #$1 ተጀምሯል! $2 ተጫዋቾች • ጠቅላላ ሽልማት: $3 ETB (አሸናፊ: $4 ETB፣ የቤት ድርሻ 10%: $5 ETB)።'],
    [/^Ball #(\d+) drawn: ([BINGO]-\d+)$/i, 'ቁጥር #$1 ወጥቷል: $2'],
    [/^BINGO VALIDATED! (.+) wins (.+) ETB \(Card #(\d+), (.+)\)! House took (.+) ETB \(10%\)\.$/i, 'ቢንጎ ተረጋግጧል! $1 $2 ETB አሸንፏል (ካርድ #$3፣ $4)! የቤት ድርሻ $5 ETB (10%)።'],
    [/^All 75 numbers have been drawn with no valid Bingo\.$/i, '75ቱም ቁጥሮች ወጥተዋል፤ ትክክለኛ ቢንጎ አልተገኘም።'],
    [/^All 75 numbers drawn without a Bingo claim\.$/i, '75ቱም ቁጥሮች ወጥተዋል፤ የቢንጎ ድል አልተጠየቀም።'],
    [/^Not connected to the game server\. Please wait\.$/i, 'ከጨዋታው ሰርቨር ጋር አልተገናኘም። እባክዎ ይጠብቁ።'],
    [/^An unexpected error occurred\.$/i, 'ያልተጠበቀ ስህተት ተከስቷል።'],
    [/^Card #(\d+)$/i, 'ካርድ #$1'], [/^Card #(\d+) verified \((.+)\) after (\d+) balls\. Round pot: (.+) ETB • House (\d+%): (.+) ETB\.$/i, 'ካርድ #$1 ተረጋግጧል ($2) ከ$3 ቁጥሮች በኋላ። የዙሩ ገንዘብ: $4 ETB • የቤት ድርሻ $5: $6 ETB።'],
    [/^Row (\d+)$/i, 'ረድፍ $1'], [/^Column ([BINGO])$/i, 'አምድ $1'],
    [/^Diagonal \(TL-BR\)$/i, 'ሰያፍ (ከላይ ግራ ወደ ታች ቀኝ)'],
    [/^Diagonal \(TR-BL\)$/i, 'ሰያፍ (ከላይ ቀኝ ወደ ታች ግራ)'],
    [/^Winner Card #(\d+)$/i, 'የአሸናፊው ካርድ #$1'],
    [/^Winning Card #(\d+)$/i, 'አሸናፊ ካርድ #$1'], [/^Spectating$/i, 'ተመልካች']
  ];

  let uiLanguage = 'am';
  const originalText = new WeakMap();
  const appliedText = new WeakMap();
  const originalAttributes = new WeakMap();
  const appliedAttributes = new WeakMap();

  if (typeof window !== 'undefined') {
    try {
      const savedLanguage = window.localStorage.getItem('bingo-language');
      if (savedLanguage === 'en' || savedLanguage === 'am') uiLanguage = savedLanguage;
    } catch {}
  }

  function translateToAmharic(value) {
    const text = String(value ?? '');
    const trimmed = text.trim();
    if (!trimmed) return text;
    for (const [pattern, translation] of UI_TRANSLATIONS) {
      if (pattern.test(trimmed)) {
        const translated = trimmed.replace(pattern, translation);
        return text.replace(trimmed, translated);
      }
    }
    return text;
  }

  function translateUiText(value) {
    return uiLanguage === 'am' ? translateToAmharic(value) : String(value ?? '');
  }

  function applyTextNode(node) {
    const current = node.nodeValue;
    if (!originalText.has(node) || current !== appliedText.get(node)) {
      originalText.set(node, current);
    }
    const translated = translateUiText(originalText.get(node));
    appliedText.set(node, translated);
    if (translated !== current) node.nodeValue = translated;
  }

  function applyAttribute(element, name) {
    if (!element.hasAttribute(name)) return;
    let originals = originalAttributes.get(element);
    if (!originals) {
      originals = new Map();
      originalAttributes.set(element, originals);
    }
    let applied = appliedAttributes.get(element);
    if (!applied) {
      applied = new Map();
      appliedAttributes.set(element, applied);
    }
    const current = element.getAttribute(name);
    if (!originals.has(name) || current !== applied.get(name)) originals.set(name, current);
    const translated = translateUiText(originals.get(name));
    applied.set(name, translated);
    if (translated !== current) element.setAttribute(name, translated);
  }

  function translateUi(rootNode) {
    if (!rootNode || typeof document === 'undefined') return;
    const walker = document.createTreeWalker(rootNode, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    while (walker.nextNode()) textNodes.push(walker.currentNode);
    textNodes.forEach(applyTextNode);
    if (rootNode.nodeType === 1 && rootNode.attributes) {
      ['placeholder', 'title', 'aria-label'].forEach((name) => {
        applyAttribute(rootNode, name);
      });
      rootNode.querySelectorAll('[placeholder], [title], [aria-label]').forEach((element) => {
        ['placeholder', 'title', 'aria-label'].forEach((name) => applyAttribute(element, name));
      });
    }
  }

  function setUiLanguage(language) {
    if (language !== 'am' && language !== 'en') {
      throw new Error(`Unsupported UI language: ${language}`);
    }
    uiLanguage = language;
    if (typeof document !== 'undefined') {
      document.documentElement.lang = language;
      if (document.body) translateUi(document.body);
    }
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('bingo-language', language);
      } catch {}
      window.dispatchEvent(new CustomEvent('bingo:languagechange', { detail: { language } }));
    }
    return uiLanguage;
  }

  function getUiLanguage() {
    return uiLanguage;
  }

  if (typeof document !== 'undefined') {
    const startUiTranslation = () => {
      document.documentElement.lang = uiLanguage;
      translateUi(document.body);
      const observer = new MutationObserver((records) => {
        records.forEach((record) => {
          if (record.type === 'characterData') {
            applyTextNode(record.target);
          } else if (record.type === 'attributes') {
            applyAttribute(record.target, record.attributeName);
          } else {
            record.addedNodes.forEach((node) => {
              if (node.nodeType === 3) applyTextNode(node);
              else if (node.nodeType === 1) translateUi(node);
            });
          }
        });
      });
      observer.observe(document.body, {
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['placeholder', 'title', 'aria-label'],
        subtree: true
      });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startUiTranslation, { once: true });
    else startUiTranslation();
  }

  return {
    numberToAmharic,
    numberToAmharicPhonetic,
    formatAmharicCall,
    translateUiText,
    setUiLanguage,
    getUiLanguage
  };
});
