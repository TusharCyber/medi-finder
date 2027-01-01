const env = require('../../config/env');
const { LocalEncryptedDiskDriver } = require('./LocalEncryptedDiskDriver');
const { S3EncryptedStorageAdapter, S3CompatibleDriver } = require('./S3CompatibleDriver');

let instance = null;

function getStorageAdapter() {
  if (instance) return instance;
  if (env.storageDriver === 's3') {
    instance = new S3EncryptedStorageAdapter();
  } else {
    instance = new LocalEncryptedDiskDriver(env.localStorageDir);
  }
  return instance;
}

module.exports = {
  getStorageAdapter,
  LocalEncryptedDiskDriver,
  LocalEncryptedStorageAdapter: LocalEncryptedDiskDriver,
  S3EncryptedStorageAdapter,
  S3CompatibleDriver,
};
