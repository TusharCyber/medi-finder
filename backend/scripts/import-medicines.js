#!/usr/bin/env node
/* eslint-disable no-console */
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { sanitizeText } = require('../src/utils/sanitize');

const SOURCE_MAP = {
  openfda: 'OPENFDA_NDC',
  openfda_ndc: 'OPENFDA_NDC',
  rxnorm: 'RXNORM',
  nrces: 'NRCES_CDCI',
  nrces_cdci: 'NRCES_CDCI',
  who: 'WHO_EML',
  who_eml: 'WHO_EML',
  ema: 'EMA',
};

const DEFAULT_COUNTRY_BY_SOURCE = {
  OPENFDA_NDC: 'US',
  RXNORM: 'US',
  NRCES_CDCI: 'IN',
  WHO_EML: 'GLOBAL',
  EMA: 'EU',
};

function printUsage() {
  console.log(`
MediFind & Remind - Scalable Medicine Catalogue CLI Importer

Usage:
  node backend/scripts/import-medicines.js --source=<openfda|rxnorm|nrces|who|ema> --file=<path> [options]

Options:
  --source=<src>        Required: openfda | rxnorm | nrces | who | ema
  --file=<path>         Required: local JSON, NDJSON, RRF (RxNorm pipe-delimited), CSV, or TSV file
  --batch-size=<n>      Rows per DB upsert batch (default: 500, min: 1, max: 2000)
  --limit=<n>           Stop after N parsed candidate records (useful for testing e.g. --limit=100)
  --dry-run             Parse, normalize, and validate records without writing to PostgreSQL
  --help                Show this help text
`);
}

function parseArgs(argv) {
  const opts = {
    source: '',
    file: '',
    dryRun: false,
    batchSize: 500,
    limit: Infinity,
    help: false,
  };

  for (const arg of argv) {
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg.startsWith('--source=')) {
      opts.source = arg.slice('--source='.length).trim().toLowerCase();
    } else if (arg.startsWith('--file=')) {
      opts.file = arg.slice('--file='.length).trim();
    } else if (arg.startsWith('--batch-size=')) {
      const n = Number(arg.slice('--batch-size='.length));
      if (!Number.isInteger(n) || n < 1 || n > 2000) {
        throw new Error('--batch-size must be an integer between 1 and 2000');
      }
      opts.batchSize = n;
    } else if (arg.startsWith('--limit=')) {
      const n = Number(arg.slice('--limit='.length));
      if (!Number.isInteger(n) || n < 1) {
        throw new Error('--limit must be a positive integer');
      }
      opts.limit = n;
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return opts;
}

function cleanStr(val, maxLen) {
  if (val === undefined || val === null) return '';
  const cleaned = sanitizeText(String(val)).replace(/\s+/g, ' ').trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen).trim() : cleaned;
}

function parseBool(val, fallback = false) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') {
    const s = val.trim().toLowerCase();
    if (['true', '1', 'yes', 'y', 'essential'].includes(s)) return true;
    if (['false', '0', 'no', 'n'].includes(s)) return false;
  }
  return fallback;
}

function parseCsvLine(line, delimiter = ',') {
  const fields = [];
  let cur = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

function normalizeIngredients(raw) {
  if (Array.isArray(raw)) {
    const list = raw
      .map((item) => {
        if (item && typeof item === 'object') {
          const name = cleanStr(item.name || item.substance || item.ingredient, 120);
          const strength = cleanStr(item.strength, 60);
          return strength ? `${name} (${strength})` : name;
        }
        return cleanStr(item, 120);
      })
      .filter(Boolean);
    return list.join(', ').slice(0, 2000) || null;
  }
  const s = cleanStr(raw, 2000);
  return s || null;
}

function extractStrengthFromOpenFda(raw) {
  if (raw.strength) return cleanStr(raw.strength, 100);
  if (Array.isArray(raw.active_ingredients) && raw.active_ingredients.length > 0) {
    const parts = raw.active_ingredients
      .map((a) => cleanStr(a && a.strength, 45))
      .filter(Boolean);
    if (parts.length > 0) {
      return parts.join(' + ').slice(0, 100);
    }
  }
  return '';
}

function mapRecordToMedicine(raw, dbSource) {
  if (!raw || typeof raw !== 'object') return null;

  let brandName = cleanStr(
    raw.brand_name ||
      raw.brandName ||
      raw.proprietary_name ||
      raw.proprietaryname ||
      raw.medicine_name ||
      raw.name ||
      raw.product_name ||
      raw.str,
    200
  );

  let genericName = cleanStr(
    raw.generic_name ||
      raw.genericName ||
      raw.generic_salt ||
      raw.nonproprietaryname ||
      raw.active_substance ||
      raw.inn ||
      raw.substance_name,
    255
  );

  const activeIngredients = normalizeIngredients(
    raw.active_ingredients || raw.activeIngredients || raw.active_substance || raw.ingredients || genericName
  );

  if (!brandName && genericName) {
    brandName = cleanStr(genericName, 200);
  }
  if (!genericName && brandName) {
    genericName = cleanStr(brandName, 255);
  }

  if (!brandName || brandName.length < 2) {
    return null;
  }

  let strength =
    dbSource === 'OPENFDA_NDC'
      ? extractStrengthFromOpenFda(raw)
      : cleanStr(raw.strength || raw.dose || raw.dosage_strength, 100);

  if (!strength) {
    const match = brandName.match(/\b(\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|%)(?:\s*\/\s*\d+(?:\.\d+)?\s*(?:mg|ml|g))?)\b/i);
    strength = match ? cleanStr(match[1], 100) : 'Standard';
  }

  const dosageForm =
    cleanStr(
      raw.dosage_form || raw.dosageForm || raw.form || raw.pharm_form || raw.route_form,
      100
    ) || 'Unspecified';

  const manufacturer =
    cleanStr(
      raw.manufacturer || raw.labeler_name || raw.mah || raw.company || raw.marketing_authorisation_holder,
      200
    ) || dbSource;

  const countryCode =
    cleanStr(raw.country_code || raw.countryCode || raw.country, 10).toUpperCase() ||
    DEFAULT_COUNTRY_BY_SOURCE[dbSource] ||
    null;

  const atcCode = cleanStr(raw.atc_code || raw.atcCode || raw.atc, 32).toUpperCase() || null;

  const externalCode =
    cleanStr(
      raw.external_code ||
        raw.externalCode ||
        raw.product_ndc ||
        raw.package_ndc ||
        raw.rxcui ||
        raw.snomed_id ||
        raw.snomed_code ||
        raw.eu_number ||
        raw.ema_number ||
        raw.id ||
        raw.code,
      120
    ) || null;

  const isEssential = parseBool(
    raw.is_essential !== undefined ? raw.is_essential : raw.essential,
    dbSource === 'WHO_EML'
  );

  return {
    brand_name: brandName,
    generic_salt: cleanStr(genericName, 200),
    generic_name: genericName,
    active_ingredients: activeIngredients,
    strength,
    dosage_form: dosageForm,
    manufacturer,
    country_code: countryCode,
    atc_code: atcCode,
    is_essential: isEssential,
    source: dbSource,
    external_code: externalCode,
  };
}

function parseRrfLine(line) {
  // RxNorm RXNCONSO.RRF columns: RXCUI|LAT|TS|LUI|STT|SUI|ISPREF|RXAUI|SAUI|SCUI|SDUI|SAB|TTY|CODE|STR|SRL|SUPPRESS|CVF
  const cols = line.split('|');
  if (cols.length < 15) return null;
  const rxcui = cols[0];
  const lat = cols[1];
  const sab = cols[11];
  const tty = cols[12];
  const code = cols[13];
  const str = cols[14];
  if (lat && lat.toUpperCase() !== 'ENG') {
    return null;
  }
  return {
    external_code: rxcui || code,
    brand_name: str,
    generic_name: str,
    dosage_form: tty || 'RxNorm Concept',
    manufacturer: sab || 'RXNORM',
    country_code: 'US',
  };
}

async function* streamCsvOrDelimited(filePath, delimiter) {
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 64 * 1024 }),
    crlfDelay: Infinity,
  });

  let headers = null;
  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;

    if (delimiter === '|') {
      const parsed = parseRrfLine(rawLine);
      if (parsed) yield parsed;
      continue;
    }

    const cols = parseCsvLine(rawLine, delimiter);
    if (!headers) {
      headers = cols.map((h) => cleanStr(h, 80).toLowerCase().replace(/\s+/g, '_'));
      continue;
    }

    const obj = {};
    for (let i = 0; i < headers.length; i += 1) {
      if (headers[i]) {
        obj[headers[i]] = cols[i] !== undefined ? cols[i] : '';
      }
    }
    yield obj;
  }
}

async function* streamNdjson(filePath) {
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 64 * 1024 }),
    crlfDelay: Infinity,
  });
  for await (const rawLine of rl) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    try {
      yield JSON.parse(trimmed);
    } catch (_) {
      yield null;
    }
  }
}

/**
 * Bounded-memory streaming extractor for large JSON files formatted either as
 * top-level `[ { ... }, ... ]` OR OpenFDA-style `{ "meta": ..., "results": [ { ... }, ... ] }`.
 */
async function* streamJsonObjects(filePath) {
  const stream = fs.createReadStream(filePath, { encoding: 'utf8', highWaterMark: 64 * 1024 });

  let inTargetArray = false;
  let started = false;
  let keyBuf = '';
  let readingKey = false;
  let lastKey = '';

  let objDepth = 0;
  let objBuf = '';
  let inString = false;
  let escaped = false;

  for await (const chunk of stream) {
    for (let i = 0; i < chunk.length; i += 1) {
      const ch = chunk[i];

      if (objDepth > 0) {
        objBuf += ch;
        if (escaped) {
          escaped = false;
          continue;
        }
        if (ch === '\\' && inString) {
          escaped = true;
          continue;
        }
        if (ch === '"') {
          inString = !inString;
          continue;
        }
        if (inString) continue;

        if (ch === '{') {
          objDepth += 1;
        } else if (ch === '}') {
          objDepth -= 1;
          if (objDepth === 0) {
            try {
              yield JSON.parse(objBuf);
            } catch (_) {
              yield null;
            }
            objBuf = '';
          }
        }
        continue;
      }

      if (!started) {
        if (/\s/.test(ch)) continue;
        started = true;
        if (ch === '[') {
          inTargetArray = true;
          continue;
        }
      }

      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\' && inString) {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        if (!inString) {
          inString = true;
          if (!inTargetArray) {
            readingKey = true;
            keyBuf = '';
          }
        } else {
          inString = false;
          if (readingKey) {
            readingKey = false;
            lastKey = keyBuf;
          }
        }
        continue;
      }
      if (inString) {
        if (readingKey) keyBuf += ch;
        continue;
      }

      if (!inTargetArray) {
        if (ch === '[' && (lastKey === 'results' || lastKey === 'items' || lastKey === 'records')) {
          inTargetArray = true;
        }
        continue;
      }

      if (ch === ']') {
        inTargetArray = false;
        return;
      }

      if (ch === '{') {
        objDepth = 1;
        objBuf = '{';
      }
    }
  }
}

async function* streamFileRecords(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.rrf') {
    yield* streamCsvOrDelimited(filePath, '|');
    return;
  }
  if (ext === '.tsv') {
    yield* streamCsvOrDelimited(filePath, '\t');
    return;
  }
  if (ext === '.csv') {
    yield* streamCsvOrDelimited(filePath, ',');
    return;
  }
  if (ext === '.ndjson' || ext === '.jsonl') {
    yield* streamNdjson(filePath);
    return;
  }
  yield* streamJsonObjects(filePath);
}

function deduplicateBatch(rows) {
  const byExt = new Set();
  const byIdentity = new Set();
  const unique = [];

  for (const row of rows) {
    const idKey = `${row.brand_name.toLowerCase()}||${row.strength.toLowerCase()}||${row.dosage_form.toLowerCase()}`;
    const extKey = row.external_code ? `${row.source}||${row.external_code}` : null;

    if (byIdentity.has(idKey) || (extKey && byExt.has(extKey))) {
      continue;
    }
    byIdentity.add(idKey);
    if (extKey) byExt.add(extKey);
    unique.push(row);
  }
  return unique;
}

async function flushBatch(pool, rawBatch) {
  const batch = deduplicateBatch(rawBatch);
  if (batch.length === 0) {
    return { inserted: 0, updated: 0 };
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Look up existing rows by (source, external_code) OR (brand_name, strength, dosage_form)
    const extCodes = batch.map((r) => r.external_code).filter(Boolean);
    const sourceVal = batch[0].source;
    const brands = batch.map((r) => r.brand_name);
    const strengths = batch.map((r) => r.strength);
    const forms = batch.map((r) => r.dosage_form);

    const existingByExt = new Map();
    if (extCodes.length > 0) {
      const extRes = await client.query(
        `SELECT medicine_id, source, external_code
           FROM medicines
          WHERE source = $1
            AND external_code = ANY($2::text[])`,
        [sourceVal, extCodes]
      );
      for (const row of extRes.rows) {
        existingByExt.set(`${row.source}||${row.external_code}`, row.medicine_id);
      }
    }

    const idRes = await client.query(
      `SELECT m.medicine_id, m.brand_name, m.strength, m.dosage_form
         FROM medicines m
         JOIN UNNEST($1::text[], $2::text[], $3::text[]) AS t(b, s, d)
           ON m.brand_name = t.b AND m.strength = t.s AND m.dosage_form = t.d`,
      [brands, strengths, forms]
    );
    const existingByIdentity = new Map();
    for (const row of idRes.rows) {
      existingByIdentity.set(
        `${row.brand_name}||${row.strength}||${row.dosage_form}`,
        row.medicine_id
      );
    }

    const toUpdate = [];
    const toInsert = [];

    for (const row of batch) {
      const extId = row.external_code
        ? existingByExt.get(`${row.source}||${row.external_code}`)
        : undefined;
      const identId = existingByIdentity.get(
        `${row.brand_name}||${row.strength}||${row.dosage_form}`
      );
      const matchedId = extId || identId;
      if (matchedId) {
        toUpdate.push({ medicine_id: matchedId, ...row });
      } else {
        toInsert.push(row);
      }
    }

    let updatedCount = 0;
    if (toUpdate.length > 0) {
      const updRes = await client.query(
        `UPDATE medicines m
            SET brand_name = u.brand_name,
                generic_salt = u.generic_salt,
                generic_name = u.generic_name,
                active_ingredients = u.active_ingredients,
                strength = u.strength,
                dosage_form = u.dosage_form,
                manufacturer = u.manufacturer,
                country_code = COALESCE(u.country_code, m.country_code),
                atc_code = COALESCE(u.atc_code, m.atc_code),
                is_essential = (m.is_essential OR u.is_essential),
                external_code = COALESCE(m.external_code, u.external_code),
                updated_at = NOW()
           FROM UNNEST(
             $1::int[],
             $2::text[],
             $3::text[],
             $4::text[],
             $5::text[],
             $6::text[],
             $7::text[],
             $8::text[],
             $9::text[],
             $10::text[],
             $11::boolean[],
             $12::text[]
           ) AS u(
             medicine_id, brand_name, generic_salt, generic_name, active_ingredients,
             strength, dosage_form, manufacturer, country_code, atc_code, is_essential, external_code
           )
          WHERE m.medicine_id = u.medicine_id`,
        [
          toUpdate.map((r) => r.medicine_id),
          toUpdate.map((r) => r.brand_name),
          toUpdate.map((r) => r.generic_salt),
          toUpdate.map((r) => r.generic_name),
          toUpdate.map((r) => r.active_ingredients),
          toUpdate.map((r) => r.strength),
          toUpdate.map((r) => r.dosage_form),
          toUpdate.map((r) => r.manufacturer),
          toUpdate.map((r) => r.country_code),
          toUpdate.map((r) => r.atc_code),
          toUpdate.map((r) => r.is_essential),
          toUpdate.map((r) => r.external_code),
        ]
      );
      updatedCount = updRes.rowCount;
    }

    let insertedCount = 0;
    if (toInsert.length > 0) {
      const insRes = await client.query(
        `INSERT INTO medicines (
           brand_name, generic_salt, generic_name, active_ingredients,
           strength, dosage_form, manufacturer, country_code, atc_code,
           is_essential, source, external_code
         )
         SELECT * FROM UNNEST(
           $1::text[],
           $2::text[],
           $3::text[],
           $4::text[],
           $5::text[],
           $6::text[],
           $7::text[],
           $8::text[],
           $9::text[],
           $10::boolean[],
           $11::text[],
           $12::text[]
         )
         ON CONFLICT (brand_name, strength, dosage_form) DO NOTHING
         RETURNING medicine_id`,
        [
          toInsert.map((r) => r.brand_name),
          toInsert.map((r) => r.generic_salt),
          toInsert.map((r) => r.generic_name),
          toInsert.map((r) => r.active_ingredients),
          toInsert.map((r) => r.strength),
          toInsert.map((r) => r.dosage_form),
          toInsert.map((r) => r.manufacturer),
          toInsert.map((r) => r.country_code),
          toInsert.map((r) => r.atc_code),
          toInsert.map((r) => r.is_essential),
          toInsert.map((r) => r.source),
          toInsert.map((r) => r.external_code),
        ]
      );
      insertedCount = insRes.rowCount;
    }

    await client.query('COMMIT');
    return { inserted: insertedCount, updated: updatedCount };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function runImport(opts, pool) {
  const dbSource = SOURCE_MAP[opts.source];
  if (!dbSource) {
    throw new Error(
      `Invalid --source="${opts.source}". Expected one of: openfda, rxnorm, nrces, who, ema`
    );
  }
  if (!opts.file) {
    throw new Error('Missing required --file=<local-path>');
  }
  const resolvedPath = path.resolve(opts.file);
  if (!fs.existsSync(resolvedPath)) {
    throw new Error(`Input file not found: ${resolvedPath}`);
  }

  let sizeBefore = null;
  if (!opts.dryRun) {
    const preRes = await pool.query(
      "SELECT pg_total_relation_size('medicines')::bigint AS bytes, pg_size_pretty(pg_total_relation_size('medicines')) AS pretty"
    );
    sizeBefore = preRes.rows[0];
  }

  let parsed = 0;
  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  let batch = [];
  const dryRunSamples = [];

  for await (const raw of streamFileRecords(resolvedPath)) {
    if (parsed >= opts.limit) break;
    parsed += 1;

    const normalized = mapRecordToMedicine(raw, dbSource);
    if (!normalized) {
      skipped += 1;
      continue;
    }

    if (opts.dryRun) {
      if (dryRunSamples.length < 3) {
        dryRunSamples.push(normalized);
      }
      batch.push(normalized);
      if (batch.length >= opts.batchSize) {
        const deduped = deduplicateBatch(batch);
        skipped += batch.length - deduped.length;
        inserted += deduped.length;
        batch = [];
      }
    } else {
      batch.push(normalized);
      if (batch.length >= opts.batchSize) {
        const res = await flushBatch(pool, batch);
        inserted += res.inserted;
        updated += res.updated;
        batch = [];
      }
    }
  }

  if (batch.length > 0) {
    if (opts.dryRun) {
      const deduped = deduplicateBatch(batch);
      skipped += batch.length - deduped.length;
      inserted += deduped.length;
    } else {
      const res = await flushBatch(pool, batch);
      inserted += res.inserted;
      updated += res.updated;
    }
  }

  let sizeAfter = null;
  if (!opts.dryRun) {
    const postRes = await pool.query(
      "SELECT pg_total_relation_size('medicines')::bigint AS bytes, pg_size_pretty(pg_total_relation_size('medicines')) AS pretty"
    );
    sizeAfter = postRes.rows[0];
  }

  const summary = {
    source: dbSource,
    file: resolvedPath,
    dryRun: opts.dryRun,
    batchSize: opts.batchSize,
    limit: Number.isFinite(opts.limit) ? opts.limit : null,
    parsed,
    inserted: opts.dryRun ? 0 : inserted,
    wouldInsertOrUpsertInDryRun: opts.dryRun ? inserted : undefined,
    updated,
    skipped,
    dbSizeBefore: sizeBefore,
    dbSizeAfter: sizeAfter,
    estimatedSizeDeltaBytes:
      sizeBefore && sizeAfter ? Number(sizeAfter.bytes) - Number(sizeBefore.bytes) : 0,
    ...(opts.dryRun ? { sampleNormalizedRecords: dryRunSamples } : {}),
  };

  return summary;
}

if (require.main === module) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Argument error: ${err.message}`);
    printUsage();
    process.exit(1);
  }

  if (opts.help) {
    printUsage();
    process.exit(0);
  }

  const pool = opts.dryRun ? null : require('../src/db/pool');

  runImport(opts, pool)
    .then(async (summary) => {
      console.log('Medicine Catalogue Import Summary:');
      console.log(JSON.stringify(summary, null, 2));
      if (pool) await pool.end();
    })
    .catch(async (err) => {
      console.error('Import failed:', err.message);
      if (pool) await pool.end();
      process.exit(1);
    });
}

module.exports = {
  SOURCE_MAP,
  parseArgs,
  mapRecordToMedicine,
  streamFileRecords,
  runImport,
};
