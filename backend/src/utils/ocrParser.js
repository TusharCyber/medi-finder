const { sanitizeText } = require('./sanitize');

function normalizeDateStr(raw) {
  const clean = String(raw || '').replace(/\//g, '-').trim();
  const parts = clean.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
  }
  if (parts.length === 3 && parts[2].length === 4) {
    return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
  }
  return new Date().toISOString().slice(0, 10);
}

function defaultExpiryOneYear() {
  return new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
}

function normalizeExpiryStr(raw) {
  const clean = String(raw || '').replace(/\//g, '-').trim();
  const parts = clean.split('-');
  if (parts.length === 3) {
    return normalizeDateStr(raw);
  }
  if (parts.length === 2) {
    const monthNum = Number(parts[0]);
    if (monthNum >= 1 && monthNum <= 12) {
      const month = String(monthNum).padStart(2, '0');
      const year = parts[1].length === 2 ? `20${parts[1]}` : parts[1];
      if (/^\d{4}$/.test(year)) {
        return `${year}-${month}-28`;
      }
    }
  }
  return defaultExpiryOneYear();
}

function matchCatalogueMedicine(line, catalogue) {
  const lower = line.toLowerCase();
  // Prefer exact full brand match first
  for (const med of catalogue) {
    const brand = String(med.brand_name || '').toLowerCase();
    if (brand && lower.includes(brand)) {
      return med;
    }
  }
  // Then match strong first brand token (>= 4 chars)
  for (const med of catalogue) {
    const brand = String(med.brand_name || '').toLowerCase();
    const firstToken = brand.split(/\s+/)[0];
    if (firstToken && firstToken.length >= 4 && lower.includes(firstToken)) {
      return med;
    }
  }
  // Finally match generic salt (>= 4 chars)
  for (const med of catalogue) {
    const salt = String(med.generic_salt || '').toLowerCase();
    if (salt && salt.length >= 4 && lower.includes(salt)) {
      return med;
    }
  }
  return null;
}

function parseInvoiceFromText(rawText, catalogue) {
  const cleanedRaw = sanitizeText(rawText || '');
  const lines = cleanedRaw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let supplierName = '';
  let invoiceNumber = '';
  let invoiceDate = new Date().toISOString().slice(0, 10);
  let invoiceDateFound = false;

  const supplierLabelRegex = /^(?:supplier|vendor|distributor|from)\s*[:\-]\s*(.+)$/i;
  const invNumRegex = /(?:inv(?:oice)?\s*(?:no\.?|#|number)?[:\s\-#]*)([A-Za-z0-9][A-Za-z0-9\-\/]{2,})/i;
  const dateRegex = /(\d{4}[-\/]\d{2}[-\/]\d{2}|\d{2}[-\/]\d{2}[-\/]\d{4})/;

  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i];
    const supMatch = l.match(supplierLabelRegex);
    if (!supplierName && supMatch && supMatch[1].trim().length >= 3) {
      supplierName = supMatch[1].trim();
      continue;
    }
    if (
      !supplierName &&
      i < 4 &&
      !/invoice|tax|gst|bill|date|qty|price|batch/i.test(l) &&
      !matchCatalogueMedicine(l, catalogue) &&
      l.length >= 4
    ) {
      supplierName = l;
    }
    if (!invoiceNumber) {
      const m = l.match(invNumRegex);
      if (m) {
        invoiceNumber = m[1].trim();
      }
    }
    if (!invoiceDateFound && !matchCatalogueMedicine(l, catalogue)) {
      const dm = l.match(dateRegex);
      if (dm) {
        invoiceDate = normalizeDateStr(dm[1]);
        invoiceDateFound = true;
      }
    }
  }

  const items = [];
  const expiryRegex = /(\d{4}[-\/]\d{2}[-\/]\d{2}|\d{2}[-\/]\d{2,4})/;
  const batchRegex = /\b([A-Z]{1,5}[A-Z0-9\-]*\d+[A-Z0-9\-]*)\b/g;

  for (const line of lines) {
    const lower = line.toLowerCase();
    if (
      /^(?:supplier|vendor|invoice|bill|gst|subtotal|grand\s+total|total\s*:)/i.test(lower) ||
      (lower.includes('qty') && lower.includes('price'))
    ) {
      continue;
    }

    const matchedMed = matchCatalogueMedicine(line, catalogue);
    const expMatch = line.match(expiryRegex);
    const expiryDate = expMatch ? normalizeExpiryStr(expMatch[1]) : defaultExpiryOneYear();
    const lineNoDate = line.replace(expiryRegex, ' ');

    let lineForNumbers = lineNoDate;
    if (matchedMed) {
      const brandWord = String(matchedMed.brand_name || '').toLowerCase();
      lineForNumbers = lineNoDate.toLowerCase().replace(brandWord, ' ');
      lineForNumbers = lineForNumbers.replace(/\b\d+\s*(?:mg|mcg|ml|iu|g)\b/gi, ' ');
    }

    const nums = [...lineForNumbers.matchAll(/\b\d+(?:\.\d{1,2})?\b/g)].map(
      (m) => Number(m[0])
    );

    if (!matchedMed && nums.length < 2) {
      continue;
    }

    let batchNumber = `B-${101 + items.length}`;
    for (const bm of lineNoDate.matchAll(batchRegex)) {
      const tok = bm[1];
      if (tok.length >= 3 && !/^\d+(?:mg|mcg|ml|iu|g)$/i.test(tok)) {
        if (matchedMed && String(matchedMed.brand_name).toUpperCase().includes(tok)) {
          continue;
        }
        batchNumber = tok;
        break;
      }
    }

    const filteredNums = nums.filter((n) => Number.isFinite(n) && n > 0 && n <= 100000);
    const quantity =
      filteredNums.length >= 1 && filteredNums[0] >= 1 && filteredNums[0] <= 10000
        ? Math.round(filteredNums[0])
        : 10;
    const unitPrice =
      filteredNums.length >= 2
        ? filteredNums[filteredNums.length - 1]
        : 25.0;

    const rawName = line
      .replace(/\s+/g, ' ')
      .split(/\s{2,}|\t|\|/)[0]
      .trim();

    items.push({
      medicineId: matchedMed ? matchedMed.medicine_id : null,
      medicineName: matchedMed
        ? `${matchedMed.brand_name} (${matchedMed.strength})`
        : rawName,
      rawMedicineName: matchedMed ? matchedMed.brand_name : rawName,
      batchNumber,
      expiryDate,
      quantity: quantity > 0 ? quantity : 10,
      unitPrice: unitPrice >= 0 ? unitPrice : 25.0,
      flagged: !matchedMed,
    });
  }

  return {
    supplierName,
    invoiceNumber,
    invoiceDate,
    items,
  };
}

function parsePrescriptionFromText(rawText, catalogue) {
  const cleanedRaw = sanitizeText(rawText || '');
  const lowerText = cleanedRaw.toLowerCase();

  const matchedMap = new Map();
  const candidateNames = new Set();

  for (const med of catalogue) {
    const brand = String(med.brand_name || '');
    const salt = String(med.generic_salt || '');
    const firstWord = brand.split(/\s+/)[0].toLowerCase();

    const matchedBrand =
      (brand && lowerText.includes(brand.toLowerCase())) ||
      (firstWord.length >= 3 && lowerText.includes(firstWord));
    const matchedSalt = salt.length >= 4 && lowerText.includes(salt.toLowerCase());

    if (matchedBrand || matchedSalt) {
      matchedMap.set(med.medicine_id, {
        medicineId: med.medicine_id,
        brandName: med.brand_name,
        genericSalt: med.generic_salt,
        strength: med.strength,
        dosageForm: med.dosage_form,
      });
      candidateNames.add(matchedBrand ? med.brand_name : med.generic_salt);
    }
  }

  const ignoreWords = /^(rx|dr\.?|doctor|clinic|hospital|patient|name|age|date|signature|sig|take|daily|morning|night|after|before|meal|food|phone|address)\b/i;
  const dosageOnly = /^[\d\s\-\/xX]+(mg|ml|tab|tabs|cap|caps|od|bd|tds|hs)?$/i;

  for (const rawLine of cleanedRaw.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (line.length < 3 || ignoreWords.test(line) || dosageOnly.test(line)) {
      continue;
    }
    line = line
      .replace(/^\d+[.)]\s*/, '')
      .replace(/^(?:tab|tablet|cap|capsule|syp|syrup|inj)\.?\s+/i, '')
      .trim();
    const m = line.match(/^([A-Za-z][A-Za-z0-9\-]*(?:\s+[A-Za-z0-9\-]+)?)/);
    if (m) {
      const phrase = m[1].trim();
      if (phrase.length >= 3 && !ignoreWords.test(phrase)) {
        candidateNames.add(phrase);
      }
    }
  }

  return {
    rawText: cleanedRaw,
    matchedMedicines: [...matchedMap.values()],
    candidates: [...candidateNames].slice(0, 12),
  };
}

module.exports = {
  parseInvoiceFromText,
  parsePrescriptionFromText,
};
