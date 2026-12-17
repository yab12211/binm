const COLUMNS = [
  { letter: 'B', min: 1, max: 15 },
  { letter: 'I', min: 16, max: 30 },
  { letter: 'N', min: 31, max: 45 },
  { letter: 'G', min: 46, max: 60 },
  { letter: 'O', min: 61, max: 75 }
];

/**
 * Fisher-Yates shuffle returning a new shuffled array.
 */
function shuffle(array) {
  const copy = array.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Generates a single standard 5x5 75-ball Bingo card.
 * Grid is indexed as grid[row][col] (5 rows x 5 columns).
 * Center cell [2][2] is 'FREE'.
 */
function generateCard(id) {
  const columnValues = COLUMNS.map((col) => {
    const pool = [];
    for (let n = col.min; n <= col.max; n++) {
      pool.push(n);
    }
    return shuffle(pool).slice(0, 5);
  });

  const grid = Array.from({ length: 5 }, (_, row) =>
    Array.from({ length: 5 }, (_, col) => {
      if (row === 2 && col === 2) {
        return 'FREE';
      }
      return columnValues[col][row];
    })
  );

  return { id, grid };
}

/**
 * Canonical string key for a card grid to guarantee uniqueness among generated cards.
 */
function cardSignature(grid) {
  return grid.flat().join(',');
}

/**
 * Generates `count` unique 5x5 Bingo cards with IDs 1..count.
 */
function generateCards(count = 100) {
  const cards = [];
  const seen = new Set();
  let id = 1;

  while (cards.length < count) {
    const card = generateCard(id);
    const sig = cardSignature(card.grid);
    if (!seen.has(sig)) {
      seen.add(sig);
      cards.push(card);
      id++;
    }
  }

  return cards;
}

/**
 * Formats a drawn ball number (1..75) as "B-1", "I-16", etc.
 */
function formatBall(num) {
  if (num >= 1 && num <= 15) return `B-${num}`;
  if (num >= 16 && num <= 30) return `I-${num}`;
  if (num >= 31 && num <= 45) return `N-${num}`;
  if (num >= 46 && num <= 60) return `G-${num}`;
  if (num >= 61 && num <= 75) return `O-${num}`;
  throw new Error(`Invalid ball number: ${num}`);
}

/**
 * Validates whether a card has at least one complete Bingo line
 * (any of 5 rows, 5 columns, 2 diagonals, or 4 corners) using only numbers in `drawnNumbers`.
 * The center 'FREE' cell [2][2] is always considered matched.
 */
function validateBingo(card, drawnNumbers) {
  if (
    !card ||
    !Array.isArray(card.grid) ||
    card.grid.length !== 5
  ) {
    return { valid: false, winningLine: null, winningCells: null };
  }

  const drawnSet = drawnNumbers instanceof Set ? drawnNumbers : new Set(drawnNumbers);
  const grid = card.grid;
  if (
    !Array.isArray(grid[0]) || grid[0].length !== 5 ||
    !Array.isArray(grid[1]) || grid[1].length !== 5 ||
    !Array.isArray(grid[2]) || grid[2].length !== 5 ||
    !Array.isArray(grid[3]) || grid[3].length !== 5 ||
    !Array.isArray(grid[4]) || grid[4].length !== 5
  ) {
    return { valid: false, winningLine: null, winningCells: null };
  }

  for (let r = 0; r < 5; r++) {
    let matched = true;
    for (let c = 0; c < 5; c++) {
      const value = grid[r][c];
      if (value !== 'FREE' && !drawnSet.has(value)) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return {
        valid: true,
        winningLine: `Row ${r + 1}`,
        winningCells: [
          [r, 0], [r, 1], [r, 2], [r, 3], [r, 4]
        ]
      };
    }
  }

  for (let c = 0; c < 5; c++) {
    let matched = true;
    for (let r = 0; r < 5; r++) {
      const value = grid[r][c];
      if (value !== 'FREE' && !drawnSet.has(value)) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return {
        valid: true,
        winningLine: `Column ${COLUMNS[c].letter}`,
        winningCells: [
          [0, c], [1, c], [2, c], [3, c], [4, c]
        ]
      };
    }
  }

  let matched = true;
  for (let i = 0; i < 5; i++) {
    const value = grid[i][i];
    if (value !== 'FREE' && !drawnSet.has(value)) {
      matched = false;
      break;
    }
  }
  if (matched) {
    return {
      valid: true,
      winningLine: 'Diagonal (TL-BR)',
      winningCells: [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4]]
    };
  }

  matched = true;
  for (let i = 0; i < 5; i++) {
    const value = grid[i][4 - i];
    if (value !== 'FREE' && !drawnSet.has(value)) {
      matched = false;
      break;
    }
  }
  if (matched) {
    return {
      valid: true,
      winningLine: 'Diagonal (TR-BL)',
      winningCells: [[0, 4], [1, 3], [2, 2], [3, 1], [4, 0]]
    };
  }

  const cornerValues = [
    grid[0][0], grid[0][4], grid[4][0], grid[4][4]
  ];
  if (cornerValues.every((value) => value === 'FREE' || drawnSet.has(value))) {
    return {
      valid: true,
      winningLine: 'Four Corners',
      winningCells: [[0, 0], [0, 4], [4, 0], [4, 4]]
    };
  }

  return { valid: false, winningLine: null, winningCells: null };
}

module.exports = {
  COLUMNS,
  shuffle,
  generateCard,
  generateCards,
  formatBall,
  validateBingo
};
