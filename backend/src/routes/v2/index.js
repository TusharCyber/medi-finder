const express = require('express');
const authRoutes = require('./auth.routes');
const storageRoutes = require('./storage.routes');
const privacyRoutes = require('./privacy.routes');
const doctorRoutes = require('./doctor.routes');
const doctorRxRoutes = require('./doctorRx.routes');
const clinicalSupportRoutes = require('./clinicalSupport.routes');
const hospitalPharmacyRoutes = require('./hospitalPharmacy.routes');
const patientRxRoutes = require('./patientRx.routes');
const hospitalAdminRoutes = require('./hospitalAdmin.routes');
const adminRoutes = require('./admin.routes');

const router = express.Router();

router.use('/auth', authRoutes);
router.use('/storage', storageRoutes);
router.use('/privacy', privacyRoutes);
router.use('/doctor/rx', doctorRxRoutes);
router.use('/doctor', doctorRoutes);
router.use('/clinical-support', clinicalSupportRoutes);
router.use('/hospital-pharmacy', hospitalPharmacyRoutes);
router.use('/patient', patientRxRoutes);
router.use('/hospital-admin', hospitalAdminRoutes);
router.use('/admin', adminRoutes);

module.exports = router;
