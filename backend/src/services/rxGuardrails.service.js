const { AppError } = require('../utils/errors');

const PROHIBITED_TELECONSULT_CATEGORIES = new Set([
  'SCHEDULE_H1',
  'NDPS',
  'SCHEDULE_X',
]);

function mapScheduleToTeleconsultClass(regCategory) {
  switch (regCategory) {
    case 'OTC':
      return 'LIST_O';
    case 'SCHEDULE_H':
      return 'LIST_A';
    case 'SCHEDULE_H1':
    case 'NDPS':
    case 'SCHEDULE_X':
      return 'PROHIBITED';
    default:
      return 'LIST_A';
  }
}

/**
 * Resolves authoritative drug regulatory metadata from the database (`v2_drug_reference` and `medicines`).
 * Never trusts client-submitted `regulatory_category` or `teleconsult_class`.
 */
async function resolveAuthoritativeDrugItem(client, rawItem) {
  const genericRaw = String(rawItem.generic_name || '').trim();
  if (!genericRaw) {
    throw new AppError(400, 'Every prescription item must include generic_name.', 'VALIDATION_ERROR');
  }
  const genericUpper = genericRaw.toUpperCase();

  let refRow = null;
  if (rawItem.medicine_id) {
    const byMed = await client.query(
      `SELECT d.medicine_id, d.generic_name, d.brand_name, d.form, d.strength,
              d.teleconsult_class, d.schedule_category, d.is_habit_forming
         FROM v2_drug_reference d
        WHERE d.medicine_id = $1
        LIMIT 1`,
      [rawItem.medicine_id]
    );
    if (byMed.rowCount > 0) {
      refRow = byMed.rows[0];
    } else {
      const medRes = await client.query(
        `SELECT medicine_id, generic_salt AS generic_name, brand_name, dosage_form AS form, strength,
                teleconsult_class, schedule_category, is_habit_forming
           FROM medicines
          WHERE medicine_id = $1
          LIMIT 1`,
        [rawItem.medicine_id]
      );
      if (medRes.rowCount > 0) refRow = medRes.rows[0];
    }
  }

  if (!refRow) {
    const byGeneric = await client.query(
      `SELECT medicine_id, generic_name, brand_name, form, strength,
              teleconsult_class, schedule_category, is_habit_forming
         FROM v2_drug_reference
        WHERE UPPER(TRIM(generic_name)) = $1
           OR ($2::text <> '' AND UPPER(TRIM(COALESCE(brand_name, ''))) = $2::text)
        ORDER BY (CASE WHEN teleconsult_class = 'PROHIBITED' THEN 0 ELSE 1 END) ASC
        LIMIT 1`,
      [genericUpper, String(rawItem.brand_name || '').trim().toUpperCase()]
    );
    if (byGeneric.rowCount > 0) {
      refRow = byGeneric.rows[0];
    }
  }

  if (!refRow) {
    const byMedSalt = await client.query(
      `SELECT medicine_id, generic_salt AS generic_name, brand_name, dosage_form AS form, strength,
              teleconsult_class, schedule_category, is_habit_forming
         FROM medicines
        WHERE UPPER(TRIM(generic_salt)) = $1
           OR ($2::text <> '' AND UPPER(TRIM(brand_name)) = $2::text)
        LIMIT 1`,
      [genericUpper, String(rawItem.brand_name || '').trim().toUpperCase()]
    );
    if (byMedSalt.rowCount > 0) refRow = byMedSalt.rows[0];
  }

  const regulatoryCategory = refRow ? refRow.schedule_category : 'SCHEDULE_H';
  const teleconsultClass = refRow ? refRow.teleconsult_class : mapScheduleToTeleconsultClass(regulatoryCategory);

  return {
    medicine_id: refRow?.medicine_id || rawItem.medicine_id || null,
    generic_name_upper: genericUpper,
    generic_name: genericUpper,
    brand_name: rawItem.brand_name ? String(rawItem.brand_name).trim() : refRow?.brand_name || null,
    strength: String(rawItem.strength || refRow?.strength || 'Standard').trim(),
    dosage_form: String(rawItem.dosage_form || refRow?.form || 'TABLET').trim().toUpperCase(),
    dose_instruction: String(rawItem.dose_instruction || rawItem.dose_amount || '1-0-1').trim(),
    meal_timing: String(rawItem.meal_timing || rawItem.meal_relation || 'AFTER_FOOD').trim().toUpperCase(),
    duration_days: Number(rawItem.duration_days || 5),
    total_quantity: String(rawItem.total_quantity ?? '').trim(),
    regulatory_category: regulatoryCategory,
    teleconsult_class: teleconsultClass,
    patient_note_localized: rawItem.patient_note_localized
      ? String(rawItem.patient_note_localized).trim()
      : null,
  };
}

/**
 * Telemedicine Practice Guidelines (2020):
 * Prohibits SCHEDULE_H1, NDPS, SCHEDULE_X (or LIST PROHIBITED) via TELECONSULT.
 */
function assertTeleconsultCompliance({ consultationMode, resolvedItems }) {
  if (consultationMode !== 'TELECONSULT') return;
  const blocked = (resolvedItems || []).filter(
    (item) =>
      PROHIBITED_TELECONSULT_CATEGORIES.has(item.regulatory_category) ||
      item.teleconsult_class === 'PROHIBITED'
  );
  if (blocked.length > 0) {
    throw new AppError(
      422,
      `Telemedicine Practice Guidelines prohibit prescribing ${blocked
        .map((b) => `${b.generic_name_upper} (${b.regulatory_category})`)
        .join(', ')} during TELECONSULT. Switch to IN_PERSON consultation or remove restricted items.`,
      'TELECONSULT_DRUG_PROHIBITED',
      {
        prohibited_items: blocked.map((b) => ({
          generic_name_upper: b.generic_name_upper,
          regulatory_category: b.regulatory_category,
          teleconsult_class: b.teleconsult_class,
        })),
      }
    );
  }
}

/**
 * Drugs Rules, 1945 Rule 65(10):
 * Mandatory prescriber, clinic/hospital, patient address, dose, and total quantity before signing.
 */
function assertRule65_10Completeness({ doctorProfile, hospitalRow, prescription, items }) {
  const missing = [];
  if (!doctorProfile?.full_name) missing.push('prescriber.full_name');
  if (!doctorProfile?.qualification && !doctorProfile?.primary_qualification) {
    missing.push('prescriber.qualification');
  }
  if (!doctorProfile?.reg_number) missing.push('prescriber.reg_number');
  if (!hospitalRow?.name || !hospitalRow?.address) missing.push('hospital.name_and_address');
  if (!prescription?.patient_name || !String(prescription.patient_name).trim()) {
    missing.push('patient_name');
  }
  if (!prescription?.patient_address || !String(prescription.patient_address).trim()) {
    missing.push('patient_address');
  }
  if (!Array.isArray(items) || items.length === 0) {
    missing.push('items');
  } else {
    items.forEach((it, idx) => {
      if (!it.generic_name_upper) missing.push(`items[${idx}].generic_name_upper`);
      if (!it.dose_instruction || !String(it.dose_instruction).trim()) {
        missing.push(`items[${idx}].dose_instruction`);
      }
      if (!it.total_quantity || !String(it.total_quantity).trim()) {
        missing.push(`items[${idx}].total_quantity`);
      }
    });
  }

  if (missing.length > 0) {
    throw new AppError(
      422,
      `Drugs Rules 1945 Rule 65(10) incomplete: missing required fields (${missing.join(', ')}).`,
      'RULE_65_10_INCOMPLETE',
      { missing_fields: missing }
    );
  }
}

/**
 * Drugs Rules, 1945 Rule 65(11):
 * Blocks repeated dispensing beyond 1 + max_repeats (or 1 when allow_repeats = false).
 */
function assertDispenseRepeatAllowed({ prescription, completedDispenseCount }) {
  const allowedTotal = prescription.allow_repeats
    ? 1 + Math.max(0, Number(prescription.max_repeats || 0))
    : 1;
  if (completedDispenseCount >= allowedTotal) {
    throw new AppError(
      422,
      `Rule 65(11) repeat lock: maximum authorized dispenses (${allowedTotal}) already reached for this prescription.`,
      'REPEAT_LIMIT_EXCEEDED',
      { allowed_total: allowedTotal, dispensed_count: completedDispenseCount }
    );
  }
}

module.exports = {
  PROHIBITED_TELECONSULT_CATEGORIES,
  resolveAuthoritativeDrugItem,
  assertTeleconsultCompliance,
  assertRule65_10Completeness,
  assertDispenseRepeatAllowed,
};
