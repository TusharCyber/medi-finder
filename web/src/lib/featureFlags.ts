export function isDoctorPortalEnabledServer(): boolean {
  const raw =
    process.env.ENABLE_DOCTOR_PORTAL ??
    process.env.NEXT_PUBLIC_ENABLE_DOCTOR_PORTAL ??
    'false';
  return raw.trim().toLowerCase() === 'true';
}

export const NEXT_PUBLIC_ENABLE_DOCTOR_PORTAL =
  (process.env.NEXT_PUBLIC_ENABLE_DOCTOR_PORTAL || 'false').trim().toLowerCase() ===
  'true';
