const { INDIA_STATES_AND_UTS } = require('../db/indiaDemoHubs');

/**
 * Official State/UT Drugs Control portal URLs for manual Admin cross-checking.
 * Values are intentionally initialized to `null` unless explicitly verified and
 * added by an operator. Never fabricate or guess `.gov.in` URLs.
 */
const STATE_LICENSE_PORTALS = Object.freeze(
  INDIA_STATES_AND_UTS.reduce((acc, stateName) => {
    if (typeof stateName === 'string' && stateName.trim().length > 0) {
      acc[stateName.trim()] = null;
    }
    return acc;
  }, {})
);

function getStateLicensePortalUrl(stateName) {
  if (!stateName || typeof stateName !== 'string') {
    return null;
  }
  const trimmed = stateName.trim();
  if (!trimmed) {
    return null;
  }

  let rawUrl = null;
  if (Object.prototype.hasOwnProperty.call(STATE_LICENSE_PORTALS, trimmed)) {
    rawUrl = STATE_LICENSE_PORTALS[trimmed];
  } else {
    const lower = trimmed.toLowerCase();
    const matchedKey = Object.keys(STATE_LICENSE_PORTALS).find(
      (key) => key.toLowerCase() === lower
    );
    rawUrl = matchedKey ? STATE_LICENSE_PORTALS[matchedKey] : null;
  }

  if (typeof rawUrl === 'string' && rawUrl.trim().startsWith('https://')) {
    return rawUrl.trim();
  }
  return null;
}

module.exports = {
  STATE_LICENSE_PORTALS,
  getStateLicensePortalUrl,
};
