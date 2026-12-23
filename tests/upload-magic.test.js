const {
    validateImageMagicBytes,
    validatePdfMagicBytes,
} = require('../lib/upload-magic');

describe('upload magic-byte validation', () => {
    it('accepts JPEG / PNG / GIF / WebP signatures', () => {
        expect(validateImageMagicBytes(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('jpeg');
        expect(validateImageMagicBytes(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe('png');
        expect(validateImageMagicBytes(Buffer.from('GIF89a'))).toBe('gif');
        const webp = Buffer.alloc(12);
        Buffer.from('RIFF').copy(webp, 0);
        Buffer.from('WEBP').copy(webp, 8);
        expect(validateImageMagicBytes(webp)).toBe('webp');
    });

    it('rejects spoofed image mime payloads', () => {
        expect(validateImageMagicBytes(Buffer.from('%PDF-1.4'))).toBeNull();
        expect(validateImageMagicBytes(Buffer.from('<html>'))).toBeNull();
        expect(validateImageMagicBytes(Buffer.from(''))).toBeNull();
        expect(validateImageMagicBytes(null)).toBeNull();
    });

    it('accepts PDF magic (with optional BOM)', () => {
        expect(validatePdfMagicBytes(Buffer.from('%PDF-1.7\n'))).toBe(true);
        expect(validatePdfMagicBytes(Buffer.from([0xef, 0xbb, 0xbf, 0x25, 0x50, 0x44, 0x46, 0x2d]))).toBe(true);
    });

    it('rejects non-PDF buffers labeled as PDF', () => {
        expect(validatePdfMagicBytes(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(false);
        expect(validatePdfMagicBytes(Buffer.from('not a pdf'))).toBe(false);
        expect(validatePdfMagicBytes(null)).toBe(false);
    });
});
