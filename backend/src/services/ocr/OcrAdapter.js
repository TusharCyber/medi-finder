const { recognizeImageText } = require('../../utils/ocrImage');

class OcrAdapter {
  async extractText(/* { buffer, mimeType } */) {
    throw new Error('OcrAdapter.extractText() not implemented');
  }
}

class LocalTesseractOcrAdapter extends OcrAdapter {
  async extractText({ buffer, mimeType }) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      return { rawText: '', engine: 'none', note: 'Empty buffer' };
    }
    if (mimeType === 'application/pdf') {
      // PDFs are inspected natively via Gemini multimodal DocumentContent;
      // local Tesseract only handles raster images directly.
      return {
        rawText: '',
        engine: 'pdf-multimodal-deferred',
        note: 'PDF document deferred to multimodal document analysis.',
      };
    }
    try {
      const rawText = await recognizeImageText(buffer);
      return {
        rawText: String(rawText || '').trim(),
        engine: 'tesseract.js',
        note: null,
      };
    } catch (err) {
      return {
        rawText: '',
        engine: 'tesseract.js',
        note: err && err.message ? err.message : 'OCR fallback unavailable',
      };
    }
  }
}

function getOcrAdapter() {
  return new LocalTesseractOcrAdapter();
}

module.exports = {
  OcrAdapter,
  LocalTesseractOcrAdapter,
  getOcrAdapter,
};
