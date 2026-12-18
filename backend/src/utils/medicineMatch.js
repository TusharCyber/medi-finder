function normalizeSearchTokens(str) {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9.+]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => tok.replace(/^(\d+(?:\.\d+)?)(mg|mcg|ml|g|iu)$/i, '$1'));
}

function matchesMedicineQuery(query, row) {
  const qLower = query.toLowerCase().trim();
  if (!qLower) return false;

  const brand = row.brand_name.toLowerCase();
  const salt = row.generic_salt.toLowerCase();
  const strength = row.strength.toLowerCase();
  const combined = `${brand} ${salt} ${strength}`;

  if (
    brand.includes(qLower) ||
    salt.includes(qLower) ||
    `${brand} ${strength}`.includes(qLower) ||
    `${salt} ${strength}`.includes(qLower)
  ) {
    return true;
  }

  const qTokens = normalizeSearchTokens(qLower);
  if (qTokens.length === 0) return false;
  const combinedNormalized = normalizeSearchTokens(combined).join(' ');
  return qTokens.every((tok) => combinedNormalized.includes(tok));
}

module.exports = {
  normalizeSearchTokens,
  matchesMedicineQuery,
};
