const os = require('os');
const env = require('../config/env');
const pool = require('../db/pool');
const { recordAuditEvent } = require('./auditLog.service');
const {
  createInitialStageProgress,
  executeFiveStagePipeline,
} = require('./doctorVerificationAgent');

let workerInterval = null;
let workerRunning = false;
let lastWorkerHeartbeatAt = null;

async function enqueueVerificationJob({ client, doctorProfileId, attemptNumber = 1 }) {
  const idempotencyKey = `${doctorProfileId}:attempt:${attemptNumber}`;
  const initialProgress = createInitialStageProgress();

  const existing = await client.query(
    'SELECT * FROM ai_verification_jobs WHERE idempotency_key = $1 LIMIT 1',
    [idempotencyKey]
  );
  if (existing.rowCount > 0) {
    return existing.rows[0];
  }

  const res = await client.query(
    `INSERT INTO ai_verification_jobs (
       doctor_profile_id, attempt_number, idempotency_key,
       status, current_stage, stage_progress_json,
       next_run_at, deadline_at
     )
     VALUES ($1, $2, $3, 'QUEUED', 'SCAN_DOCUMENTS', $4::jsonb, NOW(), NOW() + INTERVAL '5 minutes')
     RETURNING *`,
    [doctorProfileId, attemptNumber, idempotencyKey, JSON.stringify(initialProgress)]
  );
  return res.rows[0];
}

async function sweepExpiredVerificationJobs() {
  const client = await pool.connect();
  const expiredIds = [];
  try {
    await client.query('BEGIN');

    const expRes = await client.query(
      `SELECT j.*, d.user_id, d.hospital_id
         FROM ai_verification_jobs j
         JOIN doctor_profiles d ON d.doctor_id = j.doctor_profile_id
        WHERE j.status IN ('QUEUED', 'PROCESSING')
          AND j.deadline_at < NOW()
        ORDER BY j.deadline_at ASC
        FOR UPDATE OF j, d SKIP LOCKED`
    );

    const timeoutReason =
      'Verification request cancelled (timeout fail-closed): 5-minute asynchronous AI verification deadline expired before completion. Escalated to Admin review queue.';

    for (const job of expRes.rows) {
      const decRes = await client.query(
        `INSERT INTO ai_verification_decisions (
           doctor_profile_id, user_id, job_id, attempt_number,
           certificate_auth_status, hospital_db_status, registry_status, merge_integrity_status,
           decision, decision_source, confidence_score, risk_score,
           summary_reason, checks_json, evidence_refs_json, merged_dossier_json,
           processing_ms, model_version, retention_until
         )
         VALUES ($1, $2, $3, $4, 'UNREADABLE', 'UNAVAILABLE', 'UNAVAILABLE', 'MISSING_DATA',
                 'CANCELLED', 'TIMEOUT_FAIL_CLOSED', 0, 100,
                 $5, $6::jsonb, '{}'::jsonb, $7::jsonb, 300000, 'timeout-sweep', NOW() + INTERVAL '1 year')
         RETURNING id`,
        [
          job.doctor_profile_id,
          job.user_id,
          job.id,
          job.attempt_number,
          timeoutReason,
          JSON.stringify([
            {
              code: 'VERIFICATION_DEADLINE',
              status: 'FAIL',
              detail: '5-minute verification deadline expired before pipeline completed.',
            },
          ]),
          JSON.stringify({
            schema_version: '1.0',
            generated_at: new Date().toISOString(),
            merge_integrity_status: 'MISSING_DATA',
            conflicts: ['Verification job exceeded 5-minute deadline.'],
            field_matrix: [],
          }),
        ]
      );
      const decisionId = decRes.rows[0].id;

      await client.query(
        `UPDATE doctor_profiles
            SET verification_status = 'CANCELLED',
                doctor_login_id = NULL,
                ai_last_decision_id = $1,
                rejection_reason = $2,
                failed_attempts_count = failed_attempts_count + 1,
                resubmit_cooldown_until = NOW() + INTERVAL '15 minutes',
                verified_at = NULL,
                updated_at = NOW()
          WHERE doctor_id = $3`,
        [decisionId, timeoutReason, job.doctor_profile_id]
      );

      await client.query(
        `INSERT INTO admin_review_queue (
           doctor_profile_id, ai_decision_id, status, denial_reason, cancellation_reason
         )
         VALUES ($1, $2, 'OPEN', $3, $3)`,
        [job.doctor_profile_id, decisionId, timeoutReason]
      );

      await client.query(
        `UPDATE ai_verification_jobs
            SET status = 'FAILED_TIMEOUT',
                last_error = 'Verification deadline (5m) exceeded.',
                completed_at = NOW()
          WHERE id = $1`,
        [job.id]
      );

      await recordAuditEvent(client, {
        actorUserId: job.user_id,
        actorRole: 'SYSTEM_AI',
        action: 'DOCTOR_AI_TIMEOUT_CANCELLED',
        targetType: 'DOCTOR_PROFILE',
        targetId: job.doctor_profile_id,
        metadata: { jobId: job.id, decisionId },
      });

      expiredIds.push(job.id);
    }

    await client.query('COMMIT');
    return { expiredCount: expiredIds.length, expiredJobIds: expiredIds };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function processNextVerificationJob(options = {}) {
  const workerId = `${os.hostname()}:${process.pid}`;
  const claimClient = await pool.connect();
  let claimedJob = null;

  try {
    await claimClient.query('BEGIN');

    const jobRes = await claimClient.query(
      `SELECT *
         FROM ai_verification_jobs
        WHERE status = 'QUEUED'
          AND next_run_at <= NOW()
        ORDER BY created_at ASC
        FOR UPDATE SKIP LOCKED
        LIMIT 1`
    );
    if (jobRes.rowCount === 0) {
      await claimClient.query('COMMIT');
      return { processed: false };
    }

    const row = jobRes.rows[0];
    const updRes = await claimClient.query(
      `UPDATE ai_verification_jobs
          SET status = 'PROCESSING',
              locked_at = NOW(),
              locked_by = $1,
              started_at = COALESCE(started_at, NOW()),
              attempt_count = attempt_count + 1
        WHERE id = $2
        RETURNING *`,
      [workerId, row.id]
    );
    claimedJob = updRes.rows[0];

    await claimClient.query(
      `UPDATE doctor_profiles
          SET verification_status = 'AI_VERIFYING',
              updated_at = NOW()
        WHERE doctor_id = $1`,
      [claimedJob.doctor_profile_id]
    );

    await claimClient.query('COMMIT');
  } catch (err) {
    await claimClient.query('ROLLBACK');
    throw err;
  } finally {
    claimClient.release();
  }

  try {
    const result = await executeFiveStagePipeline({
      pool,
      job: claimedJob,
      ...options,
    });
    return {
      processed: true,
      jobId: claimedJob.id,
      ...result,
    };
  } catch (err) {
    const errMsg = err && err.message ? err.message : 'Unexpected verification worker error';
    const nextAttempt = Number(claimedJob.attempt_count || 1);
    const maxAttempts = Number(claimedJob.max_attempts || 2);

    if (nextAttempt < maxAttempts) {
      await pool.query(
        `UPDATE ai_verification_jobs
            SET status = 'QUEUED',
                last_error = $1,
                locked_at = NULL,
                locked_by = NULL,
                next_run_at = NOW() + INTERVAL '5 seconds'
          WHERE id = $2`,
        [errMsg.slice(0, 1000), claimedJob.id]
      );
    } else {
      await pool.query(
        `UPDATE ai_verification_jobs
            SET status = 'FAILED_TIMEOUT',
                last_error = $1,
                completed_at = NOW()
          WHERE id = $2`,
        [errMsg.slice(0, 1000), claimedJob.id]
      );
    }
    throw err;
  }
}

function startVerificationWorker() {
  if (
    !env.enableDoctorPortal ||
    env.nodeEnv === 'test' ||
    process.env.ENABLE_VERIFICATION_WORKER !== 'true' ||
    workerInterval
  ) {
    return null;
  }

  lastWorkerHeartbeatAt = new Date().toISOString();
  workerInterval = setInterval(async () => {
    lastWorkerHeartbeatAt = new Date().toISOString();
    if (workerRunning) return;
    workerRunning = true;
    try {
      await sweepExpiredVerificationJobs();
      await processNextVerificationJob();
    } catch (err) {
      console.error('[VerificationWorker] Error:', err.message);
    } finally {
      workerRunning = false;
    }
  }, 3000);

  return workerInterval;
}

function getWorkerStatus() {
  return {
    enabled:
      env.enableDoctorPortal &&
      env.nodeEnv !== 'test' &&
      process.env.ENABLE_VERIFICATION_WORKER === 'true',
    running: Boolean(workerInterval),
    busy: workerRunning,
    last_heartbeat_at: lastWorkerHeartbeatAt,
  };
}

function stopVerificationWorker() {
  if (workerInterval) {
    clearInterval(workerInterval);
    workerInterval = null;
  }
}

module.exports = {
  enqueueVerificationJob,
  processNextVerificationJob,
  sweepExpiredVerificationJobs,
  startVerificationWorker,
  stopVerificationWorker,
  getWorkerStatus,
};
