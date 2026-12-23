/**
 * Magic-byte checks for uploaded buffers (defense beyond Multer mime/ext filters).
 */

function validateImageMagicBytes(buffer) {
    if (!buffer || buffer.length < 4) return null;
    const hex = buffer.slice(0, 12).toString('hex');
    if (hex.startsWith('ffd8ff')) return 'jpeg';
    if (hex.startsWith('89504e47')) return 'png';
    if (hex.startsWith('47494638')) return 'gif';
    if (hex.startsWith('52494646') && buffer.length >= 12 && buffer.slice(8, 12).toString('ascii') === 'WEBP') {
        return 'webp';
    }
    return null;
}

function validatePdfMagicBytes(buffer) {
    if (!buffer || buffer.length < 5) return false;
    // PDF files start with %PDF- (ISO 32000). Allow optional UTF-8 BOM.
    let offset = 0;
    if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
        offset = 3;
    }
    if (buffer.length < offset + 5) return false;
    return buffer.slice(offset, offset + 5).toString('ascii') === '%PDF-';
}

/**
 * Express middleware: after multer.memoryStorage, reject non-image buffers with 400.
 */
function requireImageMagicBytes(req, res, next) {
    if (!req.file || !req.file.buffer) {
        return res.status(400).json({ message: 'No image file provided' });
    }
    if (!validateImageMagicBytes(req.file.buffer)) {
        return res.status(400).json({ message: 'Only image files are allowed' });
    }
    return next();
}

/**
 * Express middleware: after multer.memoryStorage, reject non-PDF buffers with 400.
 */
function requirePdfMagicBytes(req, res, next) {
    if (!req.file || !req.file.buffer) {
        return res.status(400).json({ message: 'PDF file is required' });
    }
    if (!validatePdfMagicBytes(req.file.buffer)) {
        return res.status(400).json({ message: 'Only PDF files are allowed' });
    }
    return next();
}

module.exports = {
    validateImageMagicBytes,
    validatePdfMagicBytes,
    requireImageMagicBytes,
    requirePdfMagicBytes,
};
