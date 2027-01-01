export type RoleCode =
  | 'DOCTOR'
  | 'CLINICAL_SUPPORT'
  | 'HOSPITAL_PHARMACIST'
  | 'HOSPITAL_ADMIN';

export type ClinicalSubtype =
  | 'PHYSICIAN'
  | 'DENTIST'
  | 'PA'
  | 'NURSE'
  | 'FRONT_DESK'
  | 'PHARMACIST'
  | 'HOSPITAL_ADMIN';

export type RxAuthority = 'NONE' | 'DRAFT_ONLY' | 'DENTAL_RX' | 'FULL_RX';

export type PortalAccessScope =
  | 'CLINICAL_RX'
  | 'CLINICAL_DENTAL'
  | 'CLINICAL_ASSIST'
  | 'NURSING_VIEW'
  | 'FRONT_OFFICE'
  | 'PHARMACY_OPS'
  | 'HOSPITAL_DIRECTORY_ADMIN';

export interface LeanRoleSubtype {
  role_code: RoleCode;
  clinical_subtype: ClinicalSubtype;
  label: string;
  description: string;
  registry_type: string;
  registry_required: boolean;
  rx_authority: RxAuthority;
  portal_access_scope: PortalAccessScope;
  login_id_prefix: string;
}

export interface VerificationStageProgress {
  stage:
    | 'SCAN_DOCUMENTS'
    | 'COLLECT_RECORDS'
    | 'MERGE_DOSSIER'
    | 'CROSS_CHECK_AND_VERIFY'
    | 'FINAL_DECISION';
  status: 'PENDING' | 'RUNNING' | 'DONE' | 'FAILED';
  started_at: string | null;
  completed_at: string | null;
  detail: string | null;
}

export interface PortalStaffProfile {
  verified: boolean;
  doctor_id: string;
  doctor_login_id: string;
  role_code: RoleCode;
  clinical_subtype: ClinicalSubtype;
  rx_authority: RxAuthority;
  portal_access_scope: PortalAccessScope;
  verification_status: string;
}

export interface FieldMatrixRow {
  field: string;
  form_value: unknown;
  certificate_scan_value: unknown;
  hospital_db_value: unknown;
  council_registry_value: unknown;
  match_status: 'MATCH' | 'CONFLICT' | 'MISSING' | 'NOT_APPLICABLE';
}

export interface MergedDossier {
  schema_version?: string;
  generated_at?: string;
  certificate_scan_summary?: {
    auth_status?: string;
    hospital_id_auth_status?: string;
    clarity_score?: number;
    tamper_indicators?: string[];
  };
  blacklist_status?: string;
  duplicate_check?: {
    employee_claimed?: boolean;
    reg_number_claimed?: boolean;
    doc_hash_reused?: boolean;
  };
  field_matrix?: FieldMatrixRow[];
  conflicts?: string[];
  merge_integrity_status?: string;
}
