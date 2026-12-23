const sharp = require('sharp');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { validateImageMagicBytes } = require('../lib/upload-magic');

/** High-fidelity profile media — minimal resize, no lossy format conversion. */
const PRESETS = {
    avatar: {
        maxWidth: 1024,
        quality: 95,
        preserveFormat: true,
    },
    banner: {
        maxWidth: 3840,
        quality: 95,
        preserveFormat: true,
    },
    /** Inline post / featured images — still compressed, but less harsh than before. */
    content: {
        maxWidth: 1920,
        quality: 90,
        preserveFormat: false,
        webpQuality: 90,
    },
};

function resolveOptions(fourthArg, prefix) {
    if (typeof fourthArg === 'number') {
        return { maxWidth: fourthArg, quality: 88, preserveFormat: false, webpQuality: 80 };
    }
    if (typeof fourthArg === 'string' && PRESETS[fourthArg]) {
        return { ...PRESETS[fourthArg] };
    }
    if (fourthArg && typeof fourthArg === 'object') {
        const base = fourthArg.preset && PRESETS[fourthArg.preset]
            ? { ...PRESETS[fourthArg.preset] }
            : { maxWidth: 1200, quality: 88, preserveFormat: false, webpQuality: 80 };
        return { ...base, ...fourthArg, preset: undefined };
    }
    if (prefix === 'avatar') return { ...PRESETS.avatar };
    if (prefix === 'banner') return { ...PRESETS.banner };
    if (prefix === 'post-content' || prefix === 'post') return { ...PRESETS.content };
    return { maxWidth: 1200, quality: 88, preserveFormat: false, webpQuality: 80 };
}

function outputExtension(metadataFormat, preserveFormat) {
    if (!preserveFormat) return 'webp';
    const fmt = String(metadataFormat || '').toLowerCase();
    if (fmt === 'jpeg' || fmt === 'jpg') return 'jpg';
    if (fmt === 'png') return 'png';
    if (fmt === 'webp') return 'webp';
    if (fmt === 'gif') return 'gif';
    return 'jpg';
}

async function writeOptimizedImage(pipeline, metadata, outputPath, options) {
    const { quality, preserveFormat, webpQuality } = options;
    const fmt = String(metadata.format || '').toLowerCase();

    if (preserveFormat && fmt === 'png') {
        await pipeline.png({ compressionLevel: 6, adaptiveFiltering: true }).toFile(outputPath);
        return;
    }
    if (preserveFormat && (fmt === 'jpeg' || fmt === 'jpg')) {
        await pipeline.jpeg({ quality, mozjpeg: true }).toFile(outputPath);
        return;
    }
    if (preserveFormat && fmt === 'webp') {
        await pipeline.webp({ quality, effort: 4, smartSubsample: false }).toFile(outputPath);
        return;
    }
    if (preserveFormat && fmt === 'gif') {
        await pipeline.gif().toFile(outputPath);
        return;
    }

    await pipeline
        .webp({ quality: webpQuality ?? quality, effort: 4, smartSubsample: false })
        .toFile(outputPath);
}

/**
 * Resize and save uploaded images. Profile avatars/banners use high-quality
 * presets that keep the source format (JPEG/PNG/WebP) when possible.
 *
 * @param {Buffer} buffer
 * @param {string} folder
 * @param {string} prefix
 * @param {number|string|object} [options] - maxWidth number, preset name ('avatar'|'banner'|'content'), or options object
 * @returns {Promise<string>} filename
 */
async function optimizeImage(buffer, folder, prefix, options = {}) {
    try {
        // SEC-005: Validate magic bytes before processing
        const detectedFormat = validateImageMagicBytes(buffer);
        if (!detectedFormat) {
            const err = new Error('Only image files are allowed');
            err.code = 'INVALID_IMAGE_MAGIC';
            err.status = 400;
            throw err;
        }

        const opts = resolveOptions(options, prefix);
        const timestamp = Date.now();
        const suffix = crypto.randomBytes(8).toString('hex');

        // Guard against path traversal in folder parameter
        const sanitizedFolder = String(folder || '').replace(/\.\./g, '').replace(/[<>:"|?*]/g, '');
        const uploadsDir = path.join(__dirname, '..', sanitizedFolder);
        const resolvedDir = path.resolve(uploadsDir);
        const projectRoot = path.resolve(__dirname, '..');
        if (!resolvedDir.startsWith(projectRoot)) {
            throw new Error('Invalid upload directory: path traversal detected');
        }

        if (!fs.existsSync(resolvedDir)) {
            fs.mkdirSync(resolvedDir, { recursive: true });
        }

        const image = sharp(buffer, { animated: true });
        const metadata = await image.metadata();

        const ext = outputExtension(metadata.format, opts.preserveFormat);
        const filename = `${prefix}-${timestamp}-${suffix}.${ext}`;
        const outputPath = path.join(resolvedDir, filename);

        let pipeline = image;

        if (metadata.width && metadata.width > opts.maxWidth) {
            pipeline = pipeline.resize(opts.maxWidth, null, {
                withoutEnlargement: true,
                fit: 'inside',
            });
        }

        await writeOptimizedImage(pipeline, metadata, outputPath, opts);

        return filename;
    } catch (error) {
        if (error && (error.code === 'INVALID_IMAGE_MAGIC' || error.status === 400)) {
            throw error;
        }
        if (error && error.code === 'EACCES') {
            console.error('Image optimization failed: uploads directory not writable:', path.join(__dirname, '..', folder));
        } else {
            console.error('Image optimization failed:', error);
        }
        throw new Error('Failed to process image');
    }
}

module.exports = { optimizeImage, PRESETS, validateImageMagicBytes };
