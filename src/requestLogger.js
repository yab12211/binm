function sanitizeExternalUrl(url) {
  return String(url)
    .replace(/(\/bot)[^/]+(?=\/)/i, '$1[REDACTED]')
    .replace(/([?&](?:token|key|secret)=)[^&]+/gi, '$1[REDACTED]');
}

function logExternalRequest({
  label,
  url,
  method = 'GET',
  requestBody,
  status,
  durationMs,
  error,
  response
}) {
  const entry = {
    type: 'EXTERNAL_REQUEST',
    label,
    method,
    url: sanitizeExternalUrl(url),
    requestBody: requestBody ?? null,
    status,
    durationMs
  };
  if (error) entry.error = String(error);
  if (response !== undefined) entry.response = response;
  console.log(JSON.stringify(entry));
}

module.exports = { logExternalRequest };
