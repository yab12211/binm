const os = require('node:os');
const { createWorker } = require('tesseract.js');
const { logExternalRequest } = require('./requestLogger');
const englishData = require('@tesseract.js-data/eng');

const DEFAULT_VALIDATION_API_URL = 'https://ethiodv.com.et/verify.php';
const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;
const OCR_FAILURE_REASON =
  'Could not read a transaction number from the receipt. Enter it manually or upload a clearer screenshot.';

async function recognizeTransactionText(screenshot) {
  const image = Buffer.isBuffer(screenshot) ? screenshot : screenshot?.buffer;
  if (!Buffer.isBuffer(image) || image.length === 0 || image.length > MAX_SCREENSHOT_BYTES) {
    throw new Error('Receipt screenshot must be a non-empty image no larger than 5 MB.');
  }

  const worker = await createWorker('eng', 1, {
    langPath: englishData.langPath,
    cachePath: os.tmpdir()
  });
  try {
    const result = await worker.recognize(image);
    return result.data.text;
  } finally {
    await worker.terminate();
  }
}

function extractTransactionNumber(text) {
  const lines = String(text || '').split(/\r?\n/).map((line) => line.trim());
  const labelPattern =
    /\b(?:transaction(?:\s*(?:number|no\.?|id))?|txn(?:\s*(?:number|no\.?|id))?|reference(?:\s*(?:number|no\.?|id))?|ref(?:\s*(?:number|no\.?|id))?)\b/i;

  for (let index = 0; index < lines.length; index += 1) {
    const label = lines[index].match(labelPattern);
    if (!label) continue;

    let value = lines[index]
      .slice(label.index + label[0].length)
      .replace(/^[\s:#-]+/, '')
      .trim();
    if (!value) {
      value = lines.slice(index + 1).find(Boolean) || '';
    }

    const candidate = value.match(/^([A-Z0-9][A-Z0-9/-]{4,})/i)?.[1];
    if (
      candidate &&
      /\d/.test(candidate) &&
      !/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(candidate)
    ) {
      return candidate.toUpperCase();
    }
  }

  const dlMatch = String(text || '').match(/\bDL[A-Z0-9]{8}\b/i);
  return dlMatch ? dlMatch[0].toUpperCase() : null;
}
async function validateDeposit({
  screenshot = null,
  transactionNumber = null,
  transactionId = null,
  env = process.env,
  ocr = recognizeTransactionText,
  fetchImpl = fetch,
  timeoutMs = 120000
} = {}) {
  const accountName = env.DEPOSIT_ACCOUNT_NAME;
  const accountNumber = env.DEPOSIT_ACCOUNT_NUMBER;
  const apiUsername = env.DEPOSIT_VALIDATION_USERNAME;
  const apiSecret = env.DEPOSIT_VALIDATION_SECRET;
  const apiUrl = env.DEPOSIT_VALIDATION_API_URL || DEFAULT_VALIDATION_API_URL;

  if (!accountName || !accountNumber || !apiUsername || !apiSecret) {
    return {
      valid: false,
      reason: 'Deposit validation is not configured. Please contact support.'
    };
  }

  let resolvedTransactionNumber = String(transactionNumber || transactionId || '').trim();
  if (!resolvedTransactionNumber) {
    if (!screenshot) {
      return { valid: false, reason: 'Receipt screenshot is required when no transaction number is provided.' };
    }

    try {
      const recognizedText = await ocr(screenshot);
      resolvedTransactionNumber = extractTransactionNumber(recognizedText) || '';
    } catch {
      return { valid: false, reason: OCR_FAILURE_REASON };
    }

    if (!resolvedTransactionNumber) {
      return { valid: false, reason: OCR_FAILURE_REASON };
    }
  }

  let response;
  const requestStartedAt = Date.now();
  const requestBody = JSON.stringify({
    name: accountName,
    number: accountNumber,
    transactionNumber: resolvedTransactionNumber
  });
  try {
    const authorization = Buffer.from(`${apiUsername}:${apiSecret}`, 'utf8').toString('base64');
    response = await fetchImpl(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${authorization}`
      },
      body: requestBody,
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (error) {
    logExternalRequest({
      label: 'DEPOSIT_VALIDATION',
      url: apiUrl,
      method: 'POST',
      requestBody,
      durationMs: Date.now() - requestStartedAt,
      error: error.message
    });
    return { valid: false, reason: 'Could not reach the deposit validation service.' };
  }

  let result;
  try {
    result = await response.json();
  } catch (error) {
    logExternalRequest({
      label: 'DEPOSIT_VALIDATION',
      url: apiUrl,
      method: 'POST',
      requestBody,
      status: response.status,
      durationMs: Date.now() - requestStartedAt,
      error: error.message
    });
    if (response.status === 504) {
      return {
        valid: false,
        reason: 'Deposit validation failed. Please try again and this time provide a transaction number.'
      };
    }
    return { valid: false, reason: 'Deposit validation service returned an invalid response.' };
  }

  logExternalRequest({
    label: 'DEPOSIT_VALIDATION',
    url: apiUrl,
    method: 'POST',
    requestBody,
    status: response.status,
    durationMs: Date.now() - requestStartedAt,
    response: result
  });

  if (!response.ok) {
    return {
      valid: false,
      reason: typeof result?.message === 'string' && result.message
        ? result.message
        : typeof result?.reason === 'string' && result.reason
          ? result.reason
        : 'Deposit validation service rejected the request.'
    };
  }
  if (result?.success === true) {
    const rawAmount = result.amount;
    const amount =
      typeof rawAmount === 'number' ||
      (typeof rawAmount === 'string' && rawAmount.trim() !== '')
        ? Number(rawAmount)
        : NaN;
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) {
      return {
        valid: false,
        reason: 'Deposit validation service returned an invalid amount.'
      };
    }
    const creditedAmount = Number(amount.toFixed(2));
    if (creditedAmount <= 0) {
      return {
        valid: false,
        reason: 'Deposit validation service returned an invalid amount.'
      };
    }
    return { valid: true, amount: creditedAmount };
  }
  if (result?.success === false) {
    return {
      valid: false,
      reason: typeof result.message === 'string' && result.message
        ? result.message
        : typeof result.reason === 'string' && result.reason
          ? result.reason
        : 'Transaction validation failed.'
    };
  }
  return { valid: false, reason: 'Deposit validation service returned an invalid response.' };
}

module.exports = {
  validateDeposit,
  extractTransactionNumber
};
