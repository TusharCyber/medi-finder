const Tesseract = require('tesseract.js');

async function recognizeImageText(buffer) {
  if (process.env.VERCEL) {
    const worker = await Tesseract.createWorker('eng', 1, {
      cachePath: '/tmp',
    });
    try {
      const result = await worker.recognize(buffer);
      return result?.data?.text || '';
    } finally {
      await worker.terminate();
    }
  }
  const result = await Tesseract.recognize(buffer, 'eng');
  return result?.data?.text || '';
}

module.exports = { recognizeImageText };
