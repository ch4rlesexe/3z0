const multer = require('multer');

/**
 * Map multer / file-filter errors to safe client-facing messages (no raw stack / unknown internals).
 */
function jsonForUploadError(err) {
    if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
            return { status: 400, message: 'File too large.' };
        }
        if (err.code === 'LIMIT_UNEXPECTED_FILE') {
            return { status: 400, message: 'Unexpected file field.' };
        }
        return { status: 400, message: 'Upload failed.' };
    }
    const msg = err && err.message ? String(err.message) : '';
    // Posts and server use "..." with "!", profile routes without — same user-facing text.
    if (msg === 'Only image files are allowed!' || msg === 'Only image files are allowed') {
        return { status: 400, message: 'Only image files are allowed' };
    }
    if (msg === 'Only PDF files are allowed!' || msg === 'Only PDF files are allowed') {
        return { status: 400, message: 'Only PDF files are allowed' };
    }
    if (err && err.code === 'INVALID_IMAGE_MAGIC') {
        return { status: 400, message: 'Only image files are allowed' };
    }
    if (err && err.code === 'INVALID_PDF_MAGIC') {
        return { status: 400, message: 'Only PDF files are allowed' };
    }
    return { status: 400, message: 'Invalid upload.' };
}

module.exports = { jsonForUploadError };
