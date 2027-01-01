const express = require('express');
const env = require('../../config/env');
const authRoutes = require('./auth.routes');
const storageRoutes = require('./storage.routes');
const privacyRoutes = require('./privacy.routes');
const patientRxRoutes = require('./patientRx.routes');
const adminRoutes = require('./admin.routes');

const router = express.Router();

function featureDisabledHandler(_req, res) {
  return res.status(404).json({ error: 'FEATURE_DISABLED' });
}

router.use('/auth', authRoutes);
router.use('/storage', storageRoutes);
router.use('/privacy', privacyRoutes);
router.use('/patient', patientRxRoutes);
router.use('/admin', adminRoutes);

if (env.enableDoctorPortal) {
  // Only mount Doctor/Hospital Portal routes when ENABLE_DOCTOR_PORTAL=true
  const doctorRoutes = require('./doctor.routes');
  const doctorRxRoutes = require('./doctorRx.routes');
  const clinicalSupportRoutes = require('./clinicalSupport.routes');
  const hospitalPharmacyRoutes = require('./hospitalPharmacy.routes');
  const hospitalAdminRoutes = require('./hospitalAdmin.routes');

  router.use('/doctor/rx', doctorRxRoutes);
  router.use('/doctor', doctorRoutes);
  router.use('/clinical-support', clinicalSupportRoutes);
  router.use('/hospital-pharmacy', hospitalPharmacyRoutes);
  router.use('/hospital-admin', hospitalAdminRoutes);
} else {
  router.use('/doctor', featureDisabledHandler);
  router.use('/clinical-support', featureDisabledHandler);
  router.use('/hospital-pharmacy', featureDisabledHandler);
  router.use('/hospital-admin', featureDisabledHandler);
}

module.exports = router;
