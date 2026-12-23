// Public Product payloads evolve independently of the adapter. Preserve their
// customer fields, including source_id mappings, but never forward credential
// fields or provider internals.
const PRIVATE_FIELDS = new Set([
  'apikey', 'apitoken', 'accesstoken', 'refreshtoken', 'authorization',
  'clientsecret', 'secret', 'token', 'password', 'passwordhash', 'cookie', 'setcookie',
  'providerid', 'providerids', 'internalid', 'internalids', 'internal',
  'debug', 'traceid', 'requestid', 'sessionid', 'internalcontext',
]);
const normalize = (key) => key.toLowerCase().replace(/[^a-z0-9]/g, '');

export function publicProductData(value, parent = '', depth = 0) {
  if (depth > 80) throw new Error('Product response exceeds nesting limit');
  // Delta endpoints intentionally embed JSON in a string-valued data field.
  // Apply the same boundary inside it while preserving that public wire type.
  if (parent === 'data' && typeof value === 'string' && /^[\s]*[\[{]/.test(value)) {
    return JSON.stringify(publicProductData(JSON.parse(value), '', depth + 1));
  }
  if (Array.isArray(value)) return value.map((item) => publicProductData(item, parent, depth + 1));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !PRIVATE_FIELDS.has(normalize(key)))
      .map(([key, item]) => [key, publicProductData(item, key, depth + 1)]));
  }
  return value;
}
