const express = require('express');
const rateLimit = require('express-rate-limit');
const Tesseract = require('tesseract.js');
const { z } = require('zod');
const env = require('../config/env');
const pool = require('../db/pool');
const { authenticate } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { asyncHandler } = require('../utils/asyncHandler');
const { AppError } = require('../utils/errors');
const {
  parseInvoiceFromText,
  parsePrescriptionFromText,
} = require('../utils/ocrParser');

const router = express.Router();

const MAX_OCR_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MB

const ocrLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  skip: () => env.nodeEnv === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many OCR requests. Please wait a moment.',
    },
  },
});

const extractSchema = z
  .object({
    imageBase64: z.string().max(12 * 1024 * 1024).optional(),
    rawText: z.string().max(100000).optional(),
    mode: z.enum(['invoice', 'prescription']),
  })
  .refine(
    (d) =>
      (typeof d.imageBase64 === 'string' && d.imageBase64.trim().length > 0) ||
      (typeof d.rawText === 'string' && d.rawText.trim().length > 0),
    { message: 'Either imageBase64 or rawText is required' }
  );

function decodeAndValidateImageBase64(input) {
  const cleaned = input.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '').trim();
  if (!cleaned || !/^[A-Za-z0-9+/=\r\n]+$/.test(cleaned)) {
    throw new AppError(400, 'Invalid base64 image payload', 'INVALID_IMAGE');
  }
  const buffer = Buffer.from(cleaned, 'base64');
  if (!buffer || buffer.length === 0) {
    throw new AppError(
      400,
      'Image payload cannot be empty',
      'INVALID_IMAGE_SIZE'
    );
  }
  if (buffer.length > MAX_OCR_IMAGE_BYTES) {
    throw new AppError(
      413,
      'Uploaded image exceeds the 4 MB limit. Please capture or choose a smaller image.',
      'IMAGE_TOO_LARGE'
    );
  }

  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng =
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47;
  const isWebp =
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  const isGif = buffer.subarray(0, 4).toString('ascii') === 'GIF8';
  const isBmp = buffer.subarray(0, 2).toString('ascii') === 'BM';
  const isFtyp = buffer.subarray(4, 8).toString('ascii') === 'ftyp';

  if (!isJpeg && !isPng && !isWebp && !isGif && !isBmp && !isFtyp) {
    throw new AppError(
      400,
      'Unsupported image format. Please upload JPG, PNG, WEBP, or HEIC.',
      'UNSUPPORTED_IMAGE_FORMAT'
    );
  }

  return buffer;
}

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

router.post(
  '/extract',
  ocrLimiter,
  authenticate,
  validate(extractSchema),
  asyncHandler(async (req, res) => {
    const { imageBase64, rawText: suppliedText, mode } = req.body;

    let rawText = typeof suppliedText === 'string' ? suppliedText : '';
    if (typeof imageBase64 === 'string' && imageBase64.trim().length > 0) {
      const buffer = decodeAndValidateImageBase64(imageBase64);
      try {
        rawText = await recognizeImageText(buffer);
      } catch (err) {
        throw new AppError(
          422,
          'Unable to process image text. Please ensure the photo is clear and retry.',
          'OCR_PROCESSING_FAILED'
        );
      }
    }

    const catRes = await pool.query(
      `SELECT medicine_id, brand_name, generic_salt, dosage_form, strength
       FROM medicines
       ORDER BY brand_name ASC, strength ASC`
    );
    const catalogue = catRes.rows;

    if (mode === 'invoice') {
      const parsed = parseInvoiceFromText(rawText, catalogue);
      return res.json({
        mode,
        rawText,
        ...parsed,
      });
    }

    const parsedRx = parsePrescriptionFromText(rawText, catalogue);
    return res.json({
      mode,
      ...parsedRx,
    });
  })
);

module.exports = router;
