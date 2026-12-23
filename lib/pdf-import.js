/**
 * Convert a PDF into editable blog content (markdown → Quill delta).
 * Extracts positioned text + embedded images in reading order — not page screenshots.
 */
const path = require('path');
const sharp = require('sharp');
const {
    getDocumentProxy,
    getMeta,
    getResolvedPDFJS,
} = require('unpdf');

const MAX_PAGES = 80;
const MAX_IMAGES = 40;
const MIN_IMAGE_EDGE = 40;
const MIN_IMAGE_PIXELS = 2000;
/** Same-line Y tolerance as a fraction of median font size. */
const LINE_Y_TOLERANCE = 0.45;

/**
 * @param {Buffer|Uint8Array} pdfBuffer
 * @param {{ filename?: string }} [options]
 * @returns {Promise<{
 *   title: string,
 *   excerpt: string,
 *   markdown: string,
 *   totalPages: number,
 *   mode: 'editable',
 *   images: Array<{ buffer: Buffer, alt: string, page: number, index: number }>
 * }>}
 */
async function pdfToBlogContent(pdfBuffer, options = {}) {
    if (!pdfBuffer || !pdfBuffer.length) {
        const err = new Error('PDF file is empty');
        err.status = 400;
        throw err;
    }

    const data = toPlainUint8Array(pdfBuffer);

    let pdf;
    try {
        pdf = await getDocumentProxy(data, {
            verbosity: 0,
            isEvalSupported: false,
        });
    } catch (cause) {
        const err = new Error('Could not read this PDF. It may be damaged or password-protected.');
        err.status = 400;
        err.cause = cause;
        throw err;
    }

    const totalPages = Math.min(Number(pdf.numPages) || 0, MAX_PAGES);
    if (totalPages < 1) {
        const err = new Error('PDF has no pages');
        err.status = 400;
        throw err;
    }

    const { info } = await getMeta(pdf).catch(() => ({ info: {}, metadata: {} }));

    const images = [];
    const markdownParts = [];
    let imageSlots = 0;

    for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
        const page = await pdf.getPage(pageNum);
        const viewport = page.getViewport({ scale: 1 });
        const pageHeight = viewport.height;
        const pageWidth = viewport.width;

        let items = [];
        try {
            items = await getPageTextItemsUncombined(page);
            markBoldTextItems(items);
        } catch (textErr) {
            console.warn(`PDF page ${pageNum} text extract failed:`, textErr && textErr.message);
        }

        let pageLinks = [];
        try {
            pageLinks = await extractPageLinks(page);
            attachLinksToTextItems(items, pageLinks);
        } catch (linkErr) {
            console.warn(`PDF page ${pageNum} link extract failed:`, linkErr && linkErr.message);
        }

        let positionedImages = [];
        if (imageSlots < MAX_IMAGES) {
            try {
                positionedImages = await extractPositionedImages(page, pageHeight, pageWidth);
            } catch (imgErr) {
                console.warn(`PDF page ${pageNum} image extract failed:`, imgErr && imgErr.message);
            }
        }

        let positionedDividers = [];
        try {
            positionedDividers = await extractPositionedDividers(page, pageHeight, pageWidth);
            positionedDividers = filterDividersNearLinks(positionedDividers, pageLinks, pageHeight, pageWidth);
        } catch (divErr) {
            console.warn(`PDF page ${pageNum} divider extract failed:`, divErr && divErr.message);
        }

        const blocks = buildReadingOrderBlocks(
            items,
            positionedImages,
            pageHeight,
            pageWidth,
            positionedDividers
        );

        for (const block of blocks) {
            if (block.type === 'divider') {
                markdownParts.push('---');
                continue;
            }

            if (block.type === 'image') {
                if (imageSlots >= MAX_IMAGES) continue;
                const raw = block.image;
                let buffer;
                try {
                    buffer = await sharp(Buffer.from(raw.data), {
                        raw: {
                            width: raw.width,
                            height: raw.height,
                            channels: raw.channels,
                        },
                    })
                        .png()
                        .toBuffer();
                    const meta = await sharp(buffer).metadata();
                    const w = meta.width || 0;
                    const h = meta.height || 0;
                    if (w < MIN_IMAGE_EDGE || h < MIN_IMAGE_EDGE || w * h < MIN_IMAGE_PIXELS) {
                        continue;
                    }
                    const stats = await sharp(buffer).stats();
                    const channels = stats.channels || [];
                    const avg = channels.reduce((s, c) => s + (c.mean || 0), 0) / Math.max(channels.length, 1);
                    const stDev = channels.reduce((s, c) => s + (c.stdev || 0), 0) / Math.max(channels.length, 1);
                    if (stDev < 2 && (avg > 250 || avg < 5)) continue;
                } catch (_) {
                    continue;
                }

                imageSlots += 1;
                const index = imageSlots;
                const alt = `Figure ${index}`;
                images.push({
                    buffer,
                    alt,
                    page: pageNum,
                    index,
                });
                markdownParts.push(`![${alt}]({{IMAGE_${index}}})`);
                continue;
            }

            if (block.type === 'heading') {
                const level = Math.min(3, Math.max(1, block.level || 2));
                markdownParts.push(`${'#'.repeat(level)} ${block.text}`);
                continue;
            }

            if (block.type === 'list') {
                const marker = block.ordered ? '1.' : '-';
                markdownParts.push(`${marker} ${block.text}`);
                continue;
            }

            if (block.type === 'table' && Array.isArray(block.rows)) {
                markdownParts.push(formatGfmTable(block.headers, block.rows));
                continue;
            }

            if (block.type === 'code' && block.text) {
                markdownParts.push(`\`\`\`\n${block.text}\n\`\`\``);
                continue;
            }

            if (block.type === 'paragraph' && block.text) {
                markdownParts.push(block.text);
            }
        }
    }

    const plainForMeta = markdownParts
        .filter((p) => !/!\[/.test(p) && !/^#{1,6}\s/.test(p.trim()) && !/^(-{3,}|\*{3,}|_{3,})$/.test(p.trim()))
        .join(' ')
        .replace(/\*\*/g, '')
        .replace(/\s+/g, ' ')
        .trim();

    const title = pickTitle(info, plainForMeta, markdownParts, options.filename);
    const excerpt = pickExcerpt(plainForMeta, title);

    let markdown = markdownParts.join('\n\n').trim();
    markdown = stripDuplicateTitleHeading(markdown, title);
    markdown = polishExtractedMarkdown(markdown);

    if (!markdown && !images.length) {
        const err = new Error('Could not extract text or images from this PDF.');
        err.status = 400;
        throw err;
    }

    if (!markdown) {
        markdown = images.map((_, i) => `![Figure ${i + 1}]({{IMAGE_${i + 1}}})`).join('\n\n');
    }

    return {
        title: title.slice(0, 100),
        excerpt: excerpt.slice(0, 300),
        markdown,
        totalPages,
        mode: 'editable',
        images,
    };
}

/** Join markdown paragraph blocks split by PDF line wrapping. */
function mergeOrphanParagraphContinuations(parts) {
    const out = [];
    for (const part of parts || []) {
        const t = String(part || '').trim();
        if (!t) continue;
        if (out.length && shouldMergeMarkdownParagraphs(out[out.length - 1], t)) {
            out[out.length - 1] = `${out[out.length - 1].replace(/\s+$/, '')} ${t.replace(/^\s+/, '')}`;
            continue;
        }
        out.push(t);
    }
    return out;
}

function shouldMergeMarkdownParagraphs(prev, next) {
    const p = String(prev || '').trim();
    const n = String(next || '').trim();
    if (!p || !n) return false;
    if (/^#{1,6}\s/.test(n) || /^```/.test(n) || /^!\[/.test(n)) return false;
    if (/^\|/.test(n) || /^(-{3,}|\*{3,}|_{3,})$/.test(n)) return false;
    if (/^([•\-\u2013\u2014*]|\d+[.)])\s+/.test(n)) return false;
    if (/[.!?]["']?\s*$/.test(p) && /^[A-Z"']/.test(n) && n.split(/\s+/).length > 4) return false;
    // Version suffix split across lines: "TrafficerMC" + "2.4 (or recovered stages)"
    if (/^\d+\.\d+(?:\s*\(|\s)/.test(n) && /[A-Za-z0-9]$/.test(p)) return true;
    return shouldJoinParagraphContinuation(p, n);
}

/** True when next PDF line continues the previous paragraph (soft wrap). */
function shouldJoinParagraphContinuation(body, nextText) {
    const b = String(body || '').trim();
    const n = String(nextText || '').trim();
    if (!b || !n) return false;
    if (/^[-—–_*]{2,}$/.test(b) || /^[-—–_*]{2,}$/.test(n)) return false;
    if (/^#{1,6}\s/.test(n)) return false;
    if (looksLikeReferenceLine(n)) return false;
    if (/^([•\-\u2013\u2014*]|\d+[.)])\s+/.test(n)) return false;
    if (/[.!?]["']?\s*$/.test(b) && /^[A-Z"']/.test(n) && n.split(/\s+/).length > 4) return false;
    return shouldJoinListContinuation(b, n);
}

/**
 * Light cleanup after extraction: spacing, glued punctuation, runaway newlines.
 */
function polishExtractedMarkdown(markdown) {
    let md = String(markdown || '');
    if (!md.trim()) return md;

    md = md.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    md = md.replace(/\n{3,}/g, '\n\n');
    md = md.replace(/([a-z])([.!?])([A-Z])/g, '$1$2 $3');
    md = md.replace(/([A-Za-z])(:)([A-Za-z])/g, '$1$2 $3');
    md = md.replace(/[^\S\n]{2,}/g, ' ');
    md = md.split('\n').map((line) => line.replace(/[ \t]+$/g, '').replace(/^[ \t]+/, '')).join('\n');
    md = md.replace(/([^\n])\n(#{1,6}\s)/g, '$1\n\n$2');
    md = md.replace(/([^\n])\n(!\[)/g, '$1\n\n$2');

    md = polishInlineMarkdown(md);
    md = splitMergedListLabels(md);
    md = renumberOrderedListsInMarkdown(md);

    const parts = md.split(/\n{2,}/);
    const merged = mergeOrphanParagraphContinuations(parts);
    const out = [];
    for (const part of merged) {
        const t = part.trim();
        if (!t) continue;
        if (out.length && out[out.length - 1] === t) continue;
        if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)
            && out.length
            && /^(-{3,}|\*{3,}|_{3,})$/.test(out[out.length - 1])) {
            continue;
        }
        out.push(t);
    }
    return out.join('\n\n').trim();
}

/** Fix spacing around inline bold and figure captions. */
function polishInlineMarkdown(md) {
    let out = String(md || '');
    // Punctuation glued after bold spans
    out = out.replace(/\*\*\s+([,.;:!?])/g, '**$1');
    out = out.replace(/([(\[])\s+\*\*/g, '$1**');
    // Collapse accidental empty bold spans
    out = out.replace(/\*\*\s*\*\*/g, ' ');
    // Figure captions are labels, not emphasis
    out = out.replace(/^(-\s+)\*{1,3}(Figure\s+S\d+[^*\n]+)\*{1,3}/gim, '$1$2');
    out = out.replace(/^(#{1,6}\s+)\*{1,3}(Figure\s+S\d+[^*\n]+)\*{1,3}/gim, '$1$2');
    return out.replace(/ {2,}/g, ' ');
}

/** Split list items accidentally merged with the next bold label paragraph. */
function splitMergedListLabels(md) {
    return String(md || '')
        .replace(
            /^(-\s+IV:\s+[^\n]+?)\s+\*\*(Locate payloads:)\*\*/gim,
            '$1\n\n**$2**'
        )
        .replace(
            /^(-\s+Key:\s+[^\n]+?)\s+\*\*(IV:)\*\*/gim,
            '$1\n\n**$2**'
        );
}

/** PDF ordered lists often export every item as "1." — renumber for readable markdown. */
function renumberOrderedListsInMarkdown(md) {
    const lines = String(md || '').split('\n');
    const out = [];
    let counter = 0;
    for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) {
            out.push('');
            continue;
        }
        const ordered = /^(\d+)[.)]\s+(.+)$/.exec(trimmed);
        if (ordered) {
            counter += 1;
            out.push(`${counter}. ${ordered[2]}`);
            continue;
        }
        if (/^#{1,6}\s/.test(trimmed) || /^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)
            || /^```/.test(trimmed) || /^!\[/.test(trimmed)) {
            counter = 0;
        } else if (!/^[-*•]/.test(trimmed) && !/^\|/.test(trimmed)) {
            counter = 0;
        }
        out.push(line);
    }
    return out.join('\n');
}

/**
 * Like unpdf extractTextItems, but disableCombineTextItems so pdf.js does not
 * glue "Verdict:" + "Malware" into "Verdict:Malware".
 */
async function getPageTextItemsUncombined(page) {
    const content = await page.getTextContent({
        disableCombineTextItems: true,
        includeMarkedContent: false,
    });
    const styles = content.styles || {};
    return (content.items || [])
        .filter((item) => item && item.str != null)
        .map((item) => {
            const transform = item.transform || [1, 0, 0, 1, 0, 0];
            const c = transform[2] || 0;
            const d = transform[3] || 0;
            const fontName = item.fontName || '';
            const style = styles[fontName] || {};
            return {
                str: item.str,
                x: transform[4] || 0,
                y: transform[5] || 0,
                width: item.width || 0,
                height: item.height || 0,
                fontSize: Math.hypot(c, d) || 12,
                fontFamily: style.fontFamily || fontName || '',
                fontName,
                dir: item.dir || 'ltr',
                hasEOL: Boolean(item.hasEOL),
                linkUrl: '',
            };
        });
}

/**
 * Collect clickable Link annotations (URI actions) for a page.
 */
async function extractPageLinks(page) {
    const anns = await page.getAnnotations().catch(() => []);
    const out = [];
    for (const a of anns || []) {
        if (!a || a.subtype !== 'Link') continue;
        const url = String(a.url || a.unsafeUrl || (a.action && a.action.url) || '').trim();
        if (!/^https?:\/\//i.test(url)) continue;
        const rect = Array.isArray(a.rect) ? a.rect : [0, 0, 0, 0];
        const x1 = Math.min(Number(rect[0]) || 0, Number(rect[2]) || 0);
        const y1 = Math.min(Number(rect[1]) || 0, Number(rect[3]) || 0);
        const x2 = Math.max(Number(rect[0]) || 0, Number(rect[2]) || 0);
        const y2 = Math.max(Number(rect[1]) || 0, Number(rect[3]) || 0);
        if (x2 - x1 < 2 || y2 - y1 < 2) continue;
        out.push({ url, x1, y1, x2, y2 });
    }
    return out;
}

/**
 * Attach annotation URLs to overlapping text runs (PDF user space).
 */
function attachLinksToTextItems(items, links) {
    if (!items.length || !links.length) return;
    for (const item of items) {
        const str = String(item.str || '');
        if (!str.trim()) continue;
        const fontSize = Number(item.fontSize) || 12;
        const width = Number(item.width) > 0.5
            ? Number(item.width)
            : Math.max(fontSize * 0.5, str.replace(/\s/g, '').length * fontSize * 0.5);
        const height = Number(item.height) > 0.5 ? Number(item.height) : fontSize;
        const ix1 = Number(item.x) || 0;
        const iy1 = Number(item.y) || 0;
        const ix2 = ix1 + width;
        const iy2 = iy1 + height;

        let best = null;
        let bestArea = 0;
        for (const link of links) {
            const ox = Math.min(ix2, link.x2) - Math.max(ix1, link.x1);
            const oy = Math.min(iy2, link.y2) - Math.max(iy1, link.y1);
            if (ox <= 0 || oy <= 0) continue;
            const area = ox * oy;
            // Require meaningful horizontal overlap with the glyph run
            if (ox < Math.min(width, link.x2 - link.x1) * 0.25) continue;
            if (area > bestArea) {
                bestArea = area;
                best = link.url;
            }
        }
        if (best) item.linkUrl = best;
    }
}

function filterDividersNearLinks(dividers, links, pageHeight, pageWidth) {
    if (!dividers.length) return [];
    return dividers.filter((d) => {
        // Hairline underlines under links are not section rules.
        if ((d.height || 0) <= 1.35 && (d.width || 0) < pageWidth * 0.5) return false;

        const dividerPdfY = pageHeight - (Number(d.topY) || 0);
        for (const link of links) {
            const nearY = dividerPdfY >= link.y1 - 5 && dividerPdfY <= link.y2 + 3;
            if (!nearY) continue;
            const overlapX = Math.min((d.x || 0) + (d.width || 0), link.x2) - Math.max(d.x || 0, link.x1);
            if (overlapX > 8) return false;
        }
        return true;
    });
}

/**
 * Extract paintImageXObject ops with CTM so we know vertical position on the page.
 */
async function extractPositionedImages(page, pageHeight, pageWidth) {
    const operatorList = await page.getOperatorList();
    const { OPS } = await getResolvedPDFJS();
    const out = [];
    let transform = [1, 0, 0, 1, 0, 0];
    const stack = [];

    for (let i = 0; i < operatorList.fnArray.length; i += 1) {
        const fn = operatorList.fnArray[i];
        const args = operatorList.argsArray[i];

        if (fn === OPS.save) {
            stack.push(transform.slice());
            continue;
        }
        if (fn === OPS.restore) {
            transform = stack.pop() || [1, 0, 0, 1, 0, 0];
            continue;
        }
        if (fn === OPS.transform) {
            transform = multiplyTransform(transform, args);
            continue;
        }
        if (fn !== OPS.paintImageXObject && fn !== OPS.paintImageXObjectRepeat
            && fn !== OPS.paintInlineImageXObject && fn !== OPS.paintInlineImageXObjectGroup) {
            continue;
        }

        const imageKey = Array.isArray(args) ? args[0] : args;
        if (typeof imageKey !== 'string') continue;

        const image = await new Promise((resolve) => {
            try {
                (imageKey.startsWith('g_') ? page.commonObjs : page.objs).get(imageKey, resolve);
            } catch (_) {
                resolve(null);
            }
        });
        if (!image || !image.data || !image.width || !image.height) continue;

        const channels = image.data.length / (image.width * image.height);
        if (![1, 3, 4].includes(channels)) continue;

        // Image is painted in the unit square [0,1]x[0,1] under current CTM.
        const drawnW = Math.abs(transform[0]) || Math.abs(transform[2]) || 0;
        const drawnH = Math.abs(transform[3]) || Math.abs(transform[1]) || 0;
        const x = transform[4];
        const y = transform[5];
        // topY in top-left coords: page top is pageHeight
        const topY = pageHeight - (y + (transform[3] >= 0 ? drawnH : 0));

        out.push({
            data: image.data,
            width: image.width,
            height: image.height,
            channels,
            key: imageKey,
            x,
            topY: Number.isFinite(topY) ? topY : 0,
            drawnW,
            drawnH,
            pageWidth,
        });
    }

    return out;
}

/**
 * Detect drawn horizontal rules (stroked/filled thin wide paths).
 */
async function extractPositionedDividers(page, pageHeight, pageWidth) {
    const operatorList = await page.getOperatorList();
    const { OPS } = await getResolvedPDFJS();
    const out = [];
    let transform = [1, 0, 0, 1, 0, 0];
    const stack = [];
    const pendingRects = [];

    const paintOps = new Set([
        OPS.stroke,
        OPS.closeStroke,
        OPS.fill,
        OPS.eoFill,
        OPS.fillStroke,
        OPS.eoFillStroke,
        OPS.closeFillStroke,
        OPS.closeEOFillStroke,
    ].filter((n) => typeof n === 'number'));

    const pushDividerFromUserRect = (x, y, w, h) => {
        const pts = [
            applyCtm(transform, x, y),
            applyCtm(transform, x + w, y),
            applyCtm(transform, x, y + h),
            applyCtm(transform, x + w, y + h),
        ];
        const xs = pts.map((p) => p[0]);
        const ys = pts.map((p) => p[1]);
        const left = Math.min(...xs);
        const right = Math.max(...xs);
        const bottom = Math.min(...ys);
        const top = Math.max(...ys);
        maybePushDivider(out, left, bottom, right, top, pageWidth, pageHeight);
    };

    const flushPendingRects = () => {
        for (const r of pendingRects) {
            pushDividerFromUserRect(r.x, r.y, r.w, r.h);
        }
        pendingRects.length = 0;
    };

    for (let i = 0; i < operatorList.fnArray.length; i += 1) {
        const fn = operatorList.fnArray[i];
        const args = operatorList.argsArray[i];

        if (fn === OPS.save) {
            stack.push(transform.slice());
            continue;
        }
        if (fn === OPS.restore) {
            transform = stack.pop() || [1, 0, 0, 1, 0, 0];
            pendingRects.length = 0;
            continue;
        }
        if (fn === OPS.transform) {
            transform = multiplyTransform(transform, args);
            continue;
        }
        if (fn === OPS.rectangle && Array.isArray(args) && args.length >= 4) {
            pendingRects.push({
                x: Number(args[0]) || 0,
                y: Number(args[1]) || 0,
                w: Number(args[2]) || 0,
                h: Number(args[3]) || 0,
            });
            continue;
        }
        if (paintOps.has(fn)) {
            flushPendingRects();
            continue;
        }
        if (fn === OPS.endPath) {
            pendingRects.length = 0;
            continue;
        }
        if (fn !== OPS.constructPath) continue;

        // Modern pdf.js packs path build + paint into constructPath.
        const dividers = dividersFromConstructPathArgs(args, transform, pageWidth, pageHeight, OPS);
        for (const d of dividers) out.push(d);
    }

    return dedupeDividers(out);
}

function applyCtm(m, x, y) {
    return [
        m[0] * x + m[2] * y + m[4],
        m[1] * x + m[3] * y + m[5],
    ];
}

function maybePushDivider(out, left, bottom, right, top, pageWidth, pageHeight) {
    const width = Math.abs(right - left);
    const height = Math.abs(top - bottom);
    if (!isHorizontalRuleSize(width, height, pageWidth, pageHeight)) return;
    out.push({
        topY: pageHeight - Math.max(top, bottom),
        x: Math.min(left, right),
        width,
        height,
    });
}

function isHorizontalRuleSize(width, height, pageWidth, pageHeight) {
    const maxHeight = Math.max(2.8, pageHeight * 0.012);
    if (!(height > 0) || height > maxHeight || height >= width * 0.06) return false;
    // Hairlines must span most of the content width (avoid link underlines + table grid).
    if (height <= 1.35) return width >= pageWidth * 0.72;
    // Section rules are near full-bleed; table row borders are usually narrower.
    return width >= Math.max(280, pageWidth * 0.62);
}

/** Drop dense clusters of hairlines that are table grids, not section rules. */
function filterTableGridDividers(dividers) {
    const list = (dividers || []).slice().sort((a, b) => a.topY - b.topY);
    if (list.length < 3) return list;
    const drop = new Set();
    for (let i = 0; i < list.length; i += 1) {
        const cluster = [i];
        for (let j = i + 1; j < list.length; j += 1) {
            if (list[j].topY - list[cluster[0]].topY > 220) break;
            const w0 = list[cluster[0]].width || 0;
            const w1 = list[j].width || 0;
            if (Math.abs(w1 - w0) > Math.max(40, w0 * 0.2)) continue;
            cluster.push(j);
        }
        if (cluster.length >= 3) {
            // 3+ similar-width rules stacked tightly → table chrome
            const span = list[cluster[cluster.length - 1]].topY - list[cluster[0]].topY;
            if (span < 200 || cluster.length >= 4) {
                cluster.forEach((idx) => drop.add(idx));
            }
        }
    }
    return list.filter((_, idx) => !drop.has(idx));
}

function dividersFromConstructPathArgs(args, transform, pageWidth, pageHeight, OPS) {
    const out = [];
    if (!args || !args.length) return out;

    // Prefer explicit rectangle ops inside constructPath when present.
    let ops = null;
    let coords = null;
    if (args[0] && typeof args[0].length === 'number' && typeof args[0][0] === 'number'
        && args[1] && typeof args[1].length === 'number') {
        // [Int32Array ops, Float32Array coords, minMax?]
        const maybeOps = args[0];
        const looksLikeOps = maybeOps instanceof Int32Array
            || (Array.isArray(maybeOps) && maybeOps.every((n) => Number.isInteger(n)));
        if (looksLikeOps) {
            ops = maybeOps;
            coords = Array.from(args[1]);
        }
    }

    if (ops && coords) {
        let idx = 0;
        for (let oi = 0; oi < ops.length; oi += 1) {
            const op = ops[oi];
            if (op === OPS.rectangle) {
                if (idx + 4 <= coords.length) {
                    const x = coords[idx];
                    const y = coords[idx + 1];
                    const w = coords[idx + 2];
                    const h = coords[idx + 3];
                    idx += 4;
                    const pts = [
                        applyCtm(transform, x, y),
                        applyCtm(transform, x + w, y),
                        applyCtm(transform, x, y + h),
                        applyCtm(transform, x + w, y + h),
                    ];
                    const xs = pts.map((p) => p[0]);
                    const ys = pts.map((p) => p[1]);
                    maybePushDivider(
                        out,
                        Math.min(...xs),
                        Math.min(...ys),
                        Math.max(...xs),
                        Math.max(...ys),
                        pageWidth,
                        pageHeight
                    );
                }
                continue;
            }
            if (op === OPS.moveTo || op === OPS.lineTo) {
                idx += 2;
                continue;
            }
            if (op === OPS.curveTo) {
                idx += 6;
                continue;
            }
            if (op === OPS.curveTo2 || op === OPS.curveTo3) {
                idx += 4;
                continue;
            }
        }
    }

    // Fallback: use path bbox when it is thin + wide (typical HR stroke).
    const bbox = findConstructPathBBox(args);
    if (bbox) {
        const [x0, y0] = applyCtm(transform, bbox[0], bbox[1]);
        const [x1, y1] = applyCtm(transform, bbox[2], bbox[3]);
        maybePushDivider(
            out,
            Math.min(x0, x1),
            Math.min(y0, y1),
            Math.max(x0, x1),
            Math.max(y0, y1),
            pageWidth,
            pageHeight
        );
    }

    return out;
}

function findConstructPathBBox(args) {
    for (let i = args.length - 1; i >= 0; i -= 1) {
        const a = args[i];
        if (a && typeof a.length === 'number' && a.length === 4) {
            const nums = [Number(a[0]), Number(a[1]), Number(a[2]), Number(a[3])];
            if (nums.every((n) => Number.isFinite(n))) return nums;
        }
    }
    return null;
}

function dedupeDividers(dividers) {
    if (!dividers.length) return [];
    const sorted = dividers.slice().sort((a, b) => a.topY - b.topY || a.x - b.x);
    const out = [];
    for (const d of sorted) {
        const prev = out[out.length - 1];
        if (prev && Math.abs(prev.topY - d.topY) < 4) continue;
        out.push(d);
    }
    return out;
}

function multiplyTransform(m, n) {
    // m × n (column-major PDF transforms)
    return [
        m[0] * n[0] + m[2] * n[1],
        m[1] * n[0] + m[3] * n[1],
        m[0] * n[2] + m[2] * n[3],
        m[1] * n[2] + m[3] * n[3],
        m[0] * n[4] + m[2] * n[5] + m[4],
        m[1] * n[4] + m[3] * n[5] + m[5],
    ];
}

/**
 * Merge text lines + images + divider rules into a single top→bottom reading stream,
 * then group text into paragraphs / headings / lists.
 */
function buildReadingOrderBlocks(textItems, positionedImages, pageHeight, pageWidth, positionedDividers = []) {
    const lines = groupTextIntoLines(textItems, pageHeight, pageWidth);
    if (!lines.length && !positionedImages.length && !positionedDividers.length) return [];

    const medianFont = median(lines.map((l) => l.fontSize).filter((n) => n > 0)) || 12;
    const orderedLines = orderLinesForReading(lines, pageWidth, medianFont);

    const elements = [];
    for (const line of orderedLines) {
        elements.push({
            kind: 'line',
            topY: line.topY,
            x: line.x,
            column: line.column || 0,
            line,
        });
    }
    for (const image of positionedImages) {
        // Thin full-width drawn bars are section dividers, not figures.
        if (isHorizontalRuleSize(image.drawnW || 0, image.drawnH || 0, pageWidth, pageHeight)) {
            elements.push({
                kind: 'divider',
                topY: image.topY,
                x: image.x || 0,
                column: -1,
            });
            continue;
        }
        elements.push({
            kind: 'image',
            topY: image.topY,
            x: image.x || 0,
            column: -1,
            image,
        });
    }
    for (const divider of filterTableGridDividers(positionedDividers)) {
        elements.push({
            kind: 'divider',
            topY: divider.topY,
            x: divider.x || 0,
            column: -1,
        });
    }

    const sorted = sortElementsForReading(elements, pageWidth);
    const blocks = [];
    let lineBuffer = [];
    let bufferColumn = null;

    const flushLines = () => {
        if (!lineBuffer.length) return;
        const grouped = linesToMarkdownBlocks(lineBuffer, medianFont, pageWidth);
        for (const g of grouped) blocks.push(g);
        lineBuffer = [];
        bufferColumn = null;
    };

    for (const el of sorted) {
        if (el.kind === 'image') {
            flushLines();
            blocks.push({ type: 'image', image: el.image });
            continue;
        }
        if (el.kind === 'divider') {
            flushLines();
            // Avoid stacking duplicate rules from text + vector detection
            if (blocks.length && blocks[blocks.length - 1].type === 'divider') continue;
            blocks.push({ type: 'divider' });
            continue;
        }
        const col = el.column == null ? 0 : el.column;
        if (bufferColumn != null && col !== bufferColumn) flushLines();
        bufferColumn = col;
        lineBuffer.push(el.line);
    }
    flushLines();
    return blocks;
}

function groupTextIntoLines(textItems, pageHeight, pageWidth) {
    // Keep whitespace-only items — many PDFs encode word gaps as separate " " runs.
    const usable = (textItems || [])
        .filter((i) => i && typeof i.str === 'string' && i.str.length > 0)
        .map((i) => {
            const fontSize = Number(i.fontSize) || 12;
            const x = Number(i.x) || 0;
            const y = Number(i.y) || 0;
            const width = Number(i.width) || 0;
            return {
                str: i.str,
                x,
                y,
                width,
                fontSize,
                fontFamily: i.fontFamily || '',
                fontName: i.fontName || '',
                bold: Boolean(i.bold),
                hasEOL: Boolean(i.hasEOL),
                topY: pageHeight - y - fontSize,
                isSpace: !i.str.trim(),
                linkUrl: i.linkUrl || '',
            };
        })
        .sort((a, b) => a.topY - b.topY || a.x - b.x);

    if (!usable.length) return [];

    const medFs = medianFontSize(usable.filter((i) => !i.isSpace)) || medianFontSize(usable);
    const yTol = Math.max(2, medFs * LINE_Y_TOLERANCE);
    // Gap that likely separates columns (not word spacing)
    const colGap = Math.max(pageWidth * 0.032, medFs * 1.6);

    // First cluster by Y, then split each Y-band on large X gaps (columns).
    const yBands = [];
    let band = [usable[0]];
    for (let i = 1; i < usable.length; i += 1) {
        const item = usable[i];
        const bandTop = band.reduce((s, it) => s + it.topY, 0) / band.length;
        if (Math.abs(item.topY - bandTop) <= yTol) {
            band.push(item);
        } else {
            yBands.push(band);
            band = [item];
        }
    }
    yBands.push(band);

    const lines = [];
    for (const items of yBands) {
        const sorted = items.slice().sort((a, b) => a.x - b.x);
        let segment = [sorted[0]];
        for (let i = 1; i < sorted.length; i += 1) {
            const prev = segment[segment.length - 1];
            const cur = sorted[i];
            const gap = cur.x - (prev.x + (prev.width || 0));
            // Never column-split on whitespace-only runs
            if (!cur.isSpace && !prev.isSpace && gap > colGap) {
                lines.push(finalizeLine(startLineFromItems(segment)));
                segment = [cur];
            } else {
                segment.push(cur);
            }
        }
        lines.push(finalizeLine(startLineFromItems(segment)));
    }

    assignColumns(lines.filter((l) => l.text), pageWidth, colGap);
    return lines.filter((l) => l.text);
}

function startLineFromItems(items) {
    const first = items[0];
    return {
        items: items.slice(),
        topY: items.reduce((s, it) => s + it.topY, 0) / items.length,
        fontSize: Math.max(...items.map((it) => it.fontSize)),
        x: first.x,
        column: 0,
    };
}

function finalizeLine(line) {
    const items = line.items.slice().sort((a, b) => a.x - b.x);
    const text = joinTextItemsWithLinks(items).replace(/ {2,}/g, ' ').trim();
    const normalizedText = normalizeBulletPrefix(items, text);
    const firstContent = items.find((i) => i.str && String(i.str).trim());
    const fontVotes = {};
    for (const it of items) {
        const n = String(it.str || '').trim().length;
        if (!n) continue;
        const key = it.fontName || it.fontFamily || '';
        fontVotes[key] = (fontVotes[key] || 0) + n;
    }
    let fontName = '';
    let fontVotesBest = 0;
    for (const [k, v] of Object.entries(fontVotes)) {
        if (v > fontVotesBest) {
            fontVotesBest = v;
            fontName = k;
        }
    }
    return {
        text: normalizedText,
        topY: line.topY,
        x: firstContent ? firstContent.x : line.x,
        fontSize: line.fontSize,
        width: items.reduce((max, it) => Math.max(max, it.x + (it.width || 0)), 0)
            - (items[0] ? items[0].x : 0),
        column: 0,
        bold: isLineMostlyBold(items),
        fontName,
        hasLink: items.some((it) => it.linkUrl),
        // Keep runs for table cell re-splitting (hash/filename columns, etc.)
        items: items.filter((it) => it && !it.isSpace && String(it.str || '').trim()),
    };
}

/**
 * Many PDFs embed bold as a separate font ID (g_d0_f2) without "Bold" in the name.
 * Within each (fontFamily, size) bucket, treat non-dominant font IDs as emphasis —
 * but only if that font is never the primary face in another bucket (captions, etc.).
 */
function markBoldTextItems(items) {
    if (!items || !items.length) return;
    const buckets = new Map();
    for (const it of items) {
        const n = String(it.str || '').trim().length;
        if (!n) continue;
        const family = String(it.fontFamily || 'serif').toLowerCase();
        if (family.includes('mono')) continue;
        const size = Math.round((Number(it.fontSize) || 12) * 2) / 2;
        const key = `${family}|${size}`;
        if (!buckets.has(key)) buckets.set(key, new Map());
        const votes = buckets.get(key);
        const fontKey = String(it.fontName || it.fontFamily || '');
        votes.set(fontKey, (votes.get(fontKey) || 0) + n);
    }

    const regularByBucket = new Map();
    const primaryFonts = new Set();
    for (const [key, votes] of buckets.entries()) {
        let best = '';
        let bestN = 0;
        for (const [fontKey, n] of votes.entries()) {
            if (n > bestN) {
                bestN = n;
                best = fontKey;
            }
        }
        if (best) primaryFonts.add(best);
        if (best && votes.size >= 2) regularByBucket.set(key, best);
    }

    for (const it of items) {
        if (isBoldFont(it.fontFamily) || isBoldFont(it.fontName)) {
            it.bold = true;
            continue;
        }
        const family = String(it.fontFamily || 'serif').toLowerCase();
        if (family.includes('mono')) {
            it.bold = false;
            continue;
        }
        const size = Math.round((Number(it.fontSize) || 12) * 2) / 2;
        const key = `${family}|${size}`;
        const regular = regularByBucket.get(key);
        const fontKey = String(it.fontName || it.fontFamily || '');
        // Emphasis face: used here but never the main face of any size bucket
        it.bold = Boolean(
            regular
            && fontKey
            && fontKey !== regular
            && !primaryFonts.has(fontKey)
        );
    }
}

/**
 * Join PDF text runs, restoring spaces and wrapping bold / hyperlinks as markdown.
 */
function joinTextItemsWithLinks(items) {
    const segments = [];
    let buf = '';
    let bufLink = '';
    let bufBold = false;
    let prev = null;

    const flush = () => {
        const piece = buf.replace(/ {2,}/g, ' ');
        if (!piece.trim() && !bufLink) {
            buf = '';
            bufLink = '';
            bufBold = false;
            return;
        }
        segments.push({ text: piece, linkUrl: bufLink || '', bold: bufBold });
        buf = '';
        bufLink = '';
        bufBold = false;
    };

    for (const it of items) {
        let piece = String(it.str || '').replace(/[\t\r\n]+/g, ' ');
        if (!piece) continue;
        const linkUrl = String(it.linkUrl || '').trim();
        const bold = Boolean(it.bold);

        if (!piece.trim()) {
            if (buf && !/\s$/.test(buf)) buf += ' ';
            prev = it;
            continue;
        }

        if (prev) {
            const fontSize = Math.max(Number(it.fontSize) || 12, Number(prev.fontSize) || 12);
            const prevWidth = estimateItemWidth(prev, fontSize);
            const gap = it.x - (prev.x + prevWidth);
            const alreadySpaced = /\s$/.test(buf) || /^\s/.test(piece);
            // Link / bold boundary → flush before mixing styles
            if (buf && ((bufLink || linkUrl) && bufLink !== linkUrl || bufBold !== bold)) {
                flush();
            } else if (!alreadySpaced && buf) {
                if (gap >= fontSize * 0.06) buf += ' ';
                else if (gap >= -fontSize * 0.55 && shouldInferSpace(buf, piece)) buf += ' ';
            }
        } else if (buf && ((bufLink || linkUrl) && bufLink !== linkUrl || bufBold !== bold)) {
            flush();
        }

        if (!buf) {
            bufLink = linkUrl;
            bufBold = bold;
        }
        if (/^\s/.test(piece) && /\s$/.test(buf)) piece = piece.replace(/^\s+/, '');
        buf += piece;
        prev = it;
    }
    flush();

    return segments.map((seg) => {
        let t = String(seg.text || '').trim();
        if (!t) return '';
        if (seg.linkUrl && /^https?:\/\//i.test(seg.linkUrl)) {
            const label = t.replace(/[\[\]]/g, '');
            t = `[${label}](${seg.linkUrl})`;
        }
        if (seg.bold && !/^\*\*[\s\S]*\*\*$/.test(t) && !/^Figure\s+S\d+/i.test(t)) {
            t = `**${t.replace(/\*\*/g, '')}**`;
        }
        return t;
    }).filter(Boolean).join(' ');
}

function isLineMostlyBold(items) {
    let bold = 0;
    let total = 0;
    for (const it of items) {
        const n = String(it.str || '').trim().length;
        if (!n) continue;
        total += n;
        if (it.bold || isBoldFont(it.fontFamily) || isBoldFont(it.fontName)) bold += n;
    }
    return total > 0 && bold / total >= 0.55;
}

function isBoldFont(name) {
    return /bold|black|heavy|semibold|demibold|extrabold|mediubold/i.test(String(name || ''));
}

/**
 * Join PDF text runs, restoring spaces that extractors often drop.
 */
function joinTextItemsWithSpaces(items) {
    let text = '';
    let prev = null;
    for (const it of items) {
        let piece = String(it.str || '').replace(/[\t\r\n]+/g, ' ');
        if (!piece) continue;

        if (!piece.trim()) {
            if (text && !/\s$/.test(text)) text += ' ';
            prev = it;
            continue;
        }

        if (prev) {
            const fontSize = Math.max(Number(it.fontSize) || 12, Number(prev.fontSize) || 12);
            const prevWidth = estimateItemWidth(prev, fontSize);
            const gap = it.x - (prev.x + prevWidth);
            const alreadySpaced = /\s$/.test(text) || /^\s/.test(piece);
            if (!alreadySpaced) {
                if (gap >= fontSize * 0.06) {
                    text += ' ';
                } else if (gap >= -fontSize * 0.55 && shouldInferSpace(text, piece)) {
                    text += ' ';
                }
            }
        }

        // Keep internal/trailing spaces from the item; strip duplicate leading space
        if (/^\s/.test(piece) && /\s$/.test(text)) {
            piece = piece.replace(/^\s+/, '');
        }
        text += piece;
        prev = it;
    }
    return text;
}

function estimateItemWidth(item, fontSize) {
    const reported = Number(item.width) || 0;
    if (reported > 0.5) return reported;
    // Some PDFs report width 0; estimate from character count.
    const chars = String(item.str || '').replace(/\s/g, '').length;
    return chars * fontSize * 0.5;
}

function shouldInferSpace(left, right) {
    const L = String(left || '').slice(-1);
    const R = String(right || '').trim().charAt(0);
    if (!L || !R) return false;
    // Lone bullet glyph glued to the next word ("-" + "Phones" → "- Phones")
    // Do not treat the first asterisk of markdown bold (`**`) as a bullet.
    if (/^[-•●◦▪▫]$/.test(L) && /[A-Za-z0-9(\[]/.test(R)) return true;
    if (L === '*' && R !== '*' && /[A-Za-z0-9(\[]/.test(R)) return true;
    // "Verdict:" + "Malware" / "in" + "DDoS" / "Manager" + "and"
    if (/[A-Za-z0-9)]$/.test(L) && /[A-Za-z0-9\u201C\u201D"(]/.test(R)) return true;
    if (/[:;,.!?]/.test(L) && /[A-Za-z0-9\u201C\u201D"(]/.test(R)) return true;
    return false;
}

/** When PDF encodes "-" as its own text run, ensure list marker spacing. */
function normalizeBulletPrefix(items, text) {
    let out = String(text || '').trim();
    if (!out) return out;
    const first = (items || []).find((it) => it && String(it.str || '').trim());
    if (first && String(first.str).trim() === '-' && items.length > 1) {
        out = out.replace(/^-\s*/, '- ');
    }
    // Do not split markdown bold (`**Verdict:**`) into a fake `*` bullet.
    if (!/^\*\*/.test(out)) {
        out = out.replace(/^([•*●◦▪▫])(\S)/, '$1 $2');
    }
    return out;
}

function assignColumns(lines, pageWidth, columnGap) {
    if (lines.length < 4) {
        for (const l of lines) l.column = 0;
        return;
    }

    // Find a vertical gap in x-starts that suggests two columns
    const starts = lines.map((l) => l.x).sort((a, b) => a - b);
    let bestGap = 0;
    let splitAt = null;
    for (let i = 1; i < starts.length; i += 1) {
        const gap = starts[i] - starts[i - 1];
        if (gap > bestGap) {
            bestGap = gap;
            splitAt = (starts[i - 1] + starts[i]) / 2;
        }
    }

    const mid = pageWidth / 2;
    // Require a true page gutter near center — table column gaps are usually left-of-center.
    let leftN = 0;
    let rightN = 0;
    if (splitAt != null) {
        for (const l of lines) {
            if (l.x < splitAt) leftN += 1;
            else rightN += 1;
        }
    }
    const hasTwoColumns = bestGap >= Math.max(columnGap, pageWidth * 0.08)
        && splitAt != null
        && splitAt > pageWidth * 0.38
        && splitAt < pageWidth * 0.62
        && leftN >= 6
        && rightN >= 6;

    if (!hasTwoColumns) {
        for (const l of lines) l.column = 0;
        return;
    }

    const divider = splitAt != null ? splitAt : mid;
    for (const l of lines) {
        // Full-width lines (title/footer spanning both columns)
        if (l.width > pageWidth * 0.55 || (l.x < divider * 0.5 && l.x + l.width > divider + pageWidth * 0.15)) {
            l.column = l.x < divider ? 0 : 1;
            // Mark as full-width-ish when it starts near left and is wide
            if (l.x < pageWidth * 0.15 && l.width > pageWidth * 0.55) l.column = -1;
        } else {
            l.column = l.x < divider ? 0 : 1;
        }
    }
}

function orderLinesForReading(lines, pageWidth, medianFont) {
    // Already have columns; sortElementsForReading handles final order.
    return lines.filter((l) => l.text);
}

function sortElementsForReading(elements, pageWidth) {
    const full = elements.filter((e) => e.kind === 'line' && e.column === -1);
    const left = elements.filter((e) => e.kind === 'line' && e.column === 0);
    const right = elements.filter((e) => e.kind === 'line' && e.column === 1);
    const images = elements.filter((e) => e.kind === 'image' || e.kind === 'divider');
    const single = elements.filter((e) => e.kind === 'line' && e.column !== -1 && e.column !== 0 && e.column !== 1);

    const byTop = (a, b) => a.topY - b.topY || a.x - b.x;

    // Single-column doc: everything together by Y (including images)
    if (!right.length) {
        return elements.slice().sort(byTop);
    }

    // Multi-column: leading full-width, then left, then right, then trailing full-width;
    // images inserted by Y relative to the stream.
    const leading = [];
    const trailing = [];
    const bodyTop = Math.min(
        ...[...left, ...right].map((e) => e.topY),
        Number.POSITIVE_INFINITY
    );

    for (const e of full.sort(byTop)) {
        if (e.topY < bodyTop - 8) leading.push(e);
        else trailing.push(e);
    }

    const body = [...left.sort(byTop), ...right.sort(byTop), ...single.sort(byTop)];
    const stream = [...leading, ...body, ...trailing];

    // Merge images into stream by topY
    const withImages = [];
    const imgs = images.slice().sort(byTop);
    let ii = 0;
    for (const el of stream) {
        while (ii < imgs.length && imgs[ii].topY <= el.topY) {
            withImages.push(imgs[ii]);
            ii += 1;
        }
        withImages.push(el);
    }
    while (ii < imgs.length) {
        withImages.push(imgs[ii]);
        ii += 1;
    }
    return withImages;
}

function linesToMarkdownBlocks(lines, medianFont, pageWidth) {
    const blocks = [];
    let para = [];
    const indexed = (lines || []).map((l, idx) => {
        if (l && l._idx == null) l._idx = idx;
        return l;
    });
    const tablePlan = planTablesFromLines(indexed, medianFont, pageWidth);
    const usedIdx = tablePlan.usedIdx;
    const tableAtIdx = tablePlan.tableAtIdx;
    const indentMargins = detectIndentMargins(indexed, medianFont);

    const bodyFont = (() => {
        const votes = {};
        for (const l of indexed) {
            if (!l.fontName || l.fontSize >= medianFont * 1.2) continue;
            const n = String(l.text || '').length;
            votes[l.fontName] = (votes[l.fontName] || 0) + n;
        }
        let best = '';
        let bestN = 0;
        for (const [k, v] of Object.entries(votes)) {
            if (v > bestN) {
                bestN = v;
                best = k;
            }
        }
        return best;
    })();

    const flushPara = () => {
        if (!para.length) return;
        const bold = para.every((l) => l.bold);
        const text = joinWrappedLines(para);
        para = [];
        if (!text) return;

        if (looksLikeReferenceLine(text) || /^([•\-\u2013\u2014*]|\d+[.)])\s+\S/.test(text)) {
            const ordered = /^\d+[.)]/.test(text);
            const body = text.replace(/^([•\-\u2013\u2014*]|\d+[.)])\s+/, '');
            blocks.push({ type: 'list', ordered, text: wrapBoldMd(body, bold) });
            return;
        }
        // Wrapped paragraph whose lines share a list indent (rare)
        if (para.length >= 2 && indentMargins.listX != null
            && para.every((l) => isVisualListLine(l, indentMargins, medianFont))) {
            for (const l of para) {
                blocks.push({ type: 'list', ordered: false, text: wrapBoldMd(l.text, l.bold) });
            }
            return;
        }
        blocks.push({ type: 'paragraph', text: wrapBoldMd(text, bold) });
    };

    for (let i = 0; i < indexed.length; i += 1) {
        if (tableAtIdx.has(i)) {
            flushPara();
            blocks.push(tableAtIdx.get(i));
            continue;
        }
        if (usedIdx.has(i)) continue;

        const line = indexed[i];
        const text = line.text;
        if (!text) continue;

        if (isTextDividerLine(text)) {
            flushPara();
            if (!(blocks.length && blocks[blocks.length - 1].type === 'divider')) {
                blocks.push({ type: 'divider' });
            }
            continue;
        }

        const wordCount = text.split(/\s+/).filter(Boolean).length;
        const larger = line.fontSize >= medianFont * 1.15;
        const slightlyLarger = line.fontSize >= medianFont * 1.08;
        const altFont = bodyFont && line.fontName && line.fontName !== bodyFont;
        const isHeading = !looksLikeReferenceLine(text)
            && !isVisualListLine(line, indentMargins, medianFont)
            && text.length <= 100
            && !/[.!?]$/.test(text)
            && wordCount <= 14
            && (
                (larger && wordCount <= 14)
                || (slightlyLarger && altFont && wordCount <= 12)
                || (line.bold && slightlyLarger && wordCount <= 10)
            );

        if (isHeading) {
            flushPara();
            const level = line.fontSize >= medianFont * 1.55 ? 1 : 2;
            blocks.push({ type: 'heading', level, text: stripOuterBold(text) });
            continue;
        }

        if (looksLikeCodeLine(line, medianFont)) {
            flushPara();
            const codeLines = [text];
            while (i + 1 < indexed.length) {
                if (usedIdx.has(i + 1) || tableAtIdx.has(i + 1)) break;
                const next = indexed[i + 1];
                if (!next || !next.text) break;
                if (!looksLikeCodeLine(next, medianFont)) break;
                const yGap = next.topY - indexed[i].topY;
                if (yGap > medianFont * 2.4) break;
                codeLines.push(next.text);
                i += 1;
            }
            blocks.push({ type: 'code', text: codeLines.join('\n') });
            continue;
        }

        const bullet = /^([•\-\u2013\u2014*●◦▪▫])\s+(.+)$/.exec(text);
        const ordered = /^(\d+)[.)]\s+(.+)$/.exec(text);
        const visualList = !bullet && !ordered && isVisualListLine(line, indentMargins, medianFont);
        if (bullet || ordered || visualList || looksLikeReferenceLine(text)) {
            flushPara();
            let body = bullet ? bullet[2].trim()
                : ordered ? ordered[2].trim()
                    : text;
            while (i + 1 < indexed.length) {
                if (usedIdx.has(i + 1) || tableAtIdx.has(i + 1)) break;
                const next = indexed[i + 1];
                const nextText = next && next.text ? String(next.text).trim() : '';
                if (!nextText) break;
                if (isTextDividerLine(nextText) || looksLikeReferenceLine(nextText)) break;
                if (/^([•\-\u2013\u2014*]|\d+[.)])\s+/.test(nextText)) break;
                // Bold field labels ("**Locate payloads:**") start a new block, not a wrap
                if (/^\*\*[^*\n]{1,80}:\*\*/.test(nextText)) break;
                if (/^(Key|IV|Locate payloads):/i.test(nextText)) break;
                // Same indent often means wrap continuation, not a new bullet
                if (isVisualListLine(next, indentMargins, medianFont)
                    && !shouldJoinListContinuation(body, nextText)) {
                    break;
                }
                const nextWords = nextText.split(/\s+/).filter(Boolean).length;
                const nextLarger = next.fontSize >= medianFont * 1.15;
                const nextAlt = bodyFont && next.fontName && next.fontName !== bodyFont;
                if (
                    nextText.length <= 100
                    && !/[.!?]$/.test(nextText)
                    && nextWords <= 14
                    && (nextLarger || (next.fontSize >= medianFont * 1.08 && nextAlt))
                    && !shouldJoinListContinuation(body, nextText)
                ) break;
                if (
                    /^[A-Z]/.test(nextText)
                    && nextWords >= 2
                    && nextWords <= 12
                    && !/[—–]/.test(nextText)
                    && !/^\[/.test(nextText)
                    && !looksLikeReferenceLine(nextText)
                    && !shouldJoinListContinuation(body, nextText)
                ) break;

                const incomplete = shouldJoinListContinuation(body, nextText)
                    || /(?:\b(the|a|an|of|for|to|in|and|or|with|from|this|these|those|no|free)-?)$/i.test(body)
                    || /[—–-]$/.test(body)
                    || /\($/.test(body)
                    || /-\s*$/.test(body)
                    || !/[.!?)]$/.test(body);
                const yGap = next.topY - indexed[i].topY;
                if (!incomplete && yGap > medianFont * 1.7) break;
                if (yGap > medianFont * 3.2) break;

                body = `${body} ${nextText}`.replace(/ {2,}/g, ' ');
                i += 1;
            }
            blocks.push({
                type: 'list',
                ordered: Boolean(ordered),
                text: wrapBoldMd(body, line.bold),
            });
            continue;
        }

        if (line.bold && text.length <= 80 && para.length === 0) {
            const next = indexed[i + 1];
            const nextIsNewBlock = !next || next.bold === false
                || (next.topY - line.topY) > medianFont * 1.6;
            if (nextIsNewBlock) {
                blocks.push({ type: 'paragraph', text: wrapBoldMd(text, true) });
                continue;
            }
        }

        if (!para.length) {
            para.push(line);
            continue;
        }

        const prev = para[para.length - 1];
        const yGap = line.topY - prev.topY;
        const continuation = shouldJoinParagraphContinuation(prev.text, text);
        const newPara = !continuation && (
            yGap > medianFont * 1.55
            || Math.abs((line.x || 0) - (prev.x || 0)) > 36
            || Boolean(prev.bold) !== Boolean(line.bold)
        );

        if (newPara) {
            flushPara();
            para.push(line);
        } else {
            para.push(line);
        }
    }

    flushPara();
    return blocks;
}

function formatGfmTable(headers, rows) {
    const cols = Math.max(
        Array.isArray(headers) ? headers.length : 0,
        ...(rows || []).map((r) => (Array.isArray(r) ? r.length : 0)),
        0
    );
    if (cols < 2) return '';

    const pad = (row) => {
        const out = [];
        for (let c = 0; c < cols; c += 1) out.push(escapeGfmCell(row && row[c] != null ? row[c] : ''));
        return out;
    };
    const head = pad(headers && headers.length ? headers : Array(cols).fill(''));
    const sep = Array(cols).fill('---');
    const lines = [
        `| ${head.join(' | ')} |`,
        `| ${sep.join(' | ')} |`,
    ];
    for (const row of rows || []) {
        lines.push(`| ${pad(row).join(' | ')} |`);
    }
    return lines.join('\n');
}

function escapeGfmCell(value) {
    return String(value == null ? '' : value)
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\|/g, '\\|');
}

/**
 * Detect left body margin + a secondary list-indent column (PDF bullets drawn without "-").
 */
function detectIndentMargins(lines, medianFont) {
    const buckets = {};
    for (const line of lines || []) {
        if (!line || !line.text) continue;
        const bucket = Math.round((line.x || 0) / 3) * 3;
        buckets[bucket] = (buckets[bucket] || 0) + 1;
    }
    const ranked = Object.entries(buckets)
        .map(([x, n]) => ({ x: Number(x), n }))
        .filter(({ n }) => n >= 2)
        .sort((a, b) => a.x - b.x);
    if (!ranked.length) return { bodyX: 0, listX: null };

    const bodyX = ranked[0].x;
    const minDelta = Math.max(14, medianFont * 1.35);
    const maxDelta = Math.max(40, medianFont * 3.6);
    let listX = null;
    for (let i = 1; i < ranked.length; i += 1) {
        const delta = ranked[i].x - bodyX;
        if (delta >= minDelta && delta <= maxDelta) {
            listX = ranked[i].x;
            break;
        }
    }
    return { bodyX, listX };
}

function looksLikeCodeLine(line, medianFont) {
    if (!line || !line.text) return false;
    const text = String(line.text).trim();
    if (!text || text.length < 3) return false;
    if (isTextDividerLine(text)) return false;
    if (/^#{1,6}\s/.test(text)) return false;
    if (looksLikeReferenceLine(text)) return false;

    const small = line.fontSize > 0 && line.fontSize <= medianFont * 0.9;
    const monoName = /mono|consolas|courier|menlo|sourcecode|cmtt|g_d0_f1/i.test(
        String(line.fontName || '')
    );
    // Env-var fragmentation, shells, markers, base64-ish, reflective invoke snippets
    const codeShape = /%%[A-Za-z0-9_]+%%/.test(text)
        || /^echo\s+/i.test(text)
        || /^exit\s+\/b\b/i.test(text)
        || /powershell\.exe/i.test(text)
        || /Assembly\.Load/i.test(text)
        || /::(Create|Load|Invoke)/.test(text)
        || /^mqlPdWEA/i.test(text)
        || (/^[A-Za-z0-9+/]+=*$/.test(text) && text.length >= 20)
        || (/^[%$\\{}|&=]/.test(text) && /[\\/%$]/.test(text) && !/^[A-Z][a-z]/.test(text));

    // Prose that merely mentions %VAR% is not a code block.
    if (/^[A-Z][a-z]+(\s+\S+){2,}/.test(text) && !/^echo\s+/i.test(text)) return false;

    if (codeShape && (small || monoName || text.length >= 24)) return true;
    if (small && monoName && text.length >= 8 && !/^[A-Z][a-z]+(\s+[a-z]+){2,}/.test(text)) {
        return true;
    }
    return false;
}

function isVisualListLine(line, margins, medianFont) {
    if (!line || !line.text || !margins || margins.listX == null) return false;
    const text = String(line.text).trim();
    if (!text || text.length > 220) return false;
    if (isTextDividerLine(text)) return false;
    if (looksLikeReferenceLine(text)) return false;
    if (/^([•\-\u2013\u2014*]|\d+[.)])\s+/.test(text)) return false;
    // Bold field labels ("**Verdict:** …") are paragraphs, not bullets
    if (/^\*\*[^*]{1,40}:\*\*/.test(text)) return false;

    const tol = Math.max(6, medianFont * 0.55);
    const x = line.x || 0;
    if (Math.abs(x - margins.listX) > tol) return false;

    // Section labels like "Network" sit on the body margin, not the list indent.
    if (Math.abs(x - margins.bodyX) <= tol) return false;

    return true;
}

/** True when next line is a wrap continuation of the current list item. */
function shouldJoinListContinuation(body, nextText) {
    const b = String(body || '').trim();
    const n = String(nextText || '').trim();
    if (!b || !n) return false;
    if (/^\[/.test(n)) return false;
    if (looksLikeReferenceLine(n)) return false;
    if (/^([•\-\u2013\u2014*]|\d+[.)])\s+/.test(n)) return false;
    if (/^\*\*[^*\n]{1,80}:\*\*/.test(n)) return false;
    // Lowercase / paren fragment continuations
    if (/^[a-z(]/.test(n)) return true;
    // Trailing close fragments: "published source)" / "camdvr.org)"
    if (/^[A-Za-z0-9.[\]_/-]+\)\.?$/.test(n) && n.split(/\s+/).length <= 5) return true;
    // Body clearly unfinished
    if (/(?:\b(the|a|an|of|for|to|in|and|or|with|from|this|these|those|no|free|into|via|as|on|at)-?)$/i.test(b)) {
        return true;
    }
    if (/[—–/-]$/.test(b) && !/^[-—–_]+$/.test(b)) return true;
    if (/\($/.test(b) || /-\s*$/.test(b)) return true;
    return false;
}

/**
 * Detect consecutive multi-column row bands and map them to table blocks.
 */
function planTablesFromLines(lines, medianFont, pageWidth) {
    const usedIdx = new Set();
    const tableAtIdx = new Map();
    const tables = extractTablesFromLines(lines, medianFont, pageWidth);
    for (const table of tables) {
        const idxs = [...new Set((table.sourceIndexes || []).filter((n) => n != null && n >= 0))]
            .sort((a, b) => a - b);
        if (!idxs.length) continue;
        idxs.forEach((i) => usedIdx.add(i));
        tableAtIdx.set(idxs[0], {
            type: 'table',
            headers: table.headers,
            rows: table.rows,
        });
    }
    return { usedIdx, tableAtIdx };
}

function extractTablesFromLines(lines, medianFont, pageWidth) {
    if (!lines || lines.length < 4) return [];
    const out = [];
    const used = new Set();

    const bracketTable = extractBracketIndexTable(lines, medianFont, pageWidth);
    if (bracketTable) {
        out.push(bracketTable);
        (bracketTable.sourceIndexes || []).forEach((i) => used.add(i));
    }

    const yTol = Math.max(2.5, medianFont * 0.55);
    const sorted = lines.slice().sort((a, b) => a.topY - b.topY || a.x - b.x);

    const bands = [];
    let band = [];
    for (const line of sorted) {
        if (!line || !line.text) continue;
        const li = line._idx != null ? line._idx : -1;
        if (li >= 0 && used.has(li)) continue;
        if (!band.length) {
            band = [line];
            continue;
        }
        const avg = band.reduce((s, l) => s + l.topY, 0) / band.length;
        if (Math.abs(line.topY - avg) <= yTol) band.push(line);
        else {
            bands.push(band);
            band = [line];
        }
    }
    if (band.length) bands.push(band);

    const rows = bands.map((b) => rowFromBand(b, medianFont, pageWidth)).filter(Boolean);
    let i = 0;
    while (i < rows.length) {
        if (rows[i].cells.length < 2) {
            i += 1;
            continue;
        }
        let j = i + 1;
        while (j < rows.length && rows[j].cells.length >= 2) j += 1;
        if (j - i >= 2) {
            const normalized = normalizeTableRows(rows.slice(i, j), pageWidth);
            if (normalized) {
                const idxs = normalized.sourceIndexes || [];
                // Don't create a second table from leftover [n] rows already captured
                const looksBracket = normalized.rows.concat([normalized.headers])
                    .some((r) => Array.isArray(r) && r[0] && /^\[\d+\]$/.test(String(r[0]).trim()));
                if (looksBracket && bracketTable) {
                    i = Math.max(j, i + 1);
                    continue;
                }
                if (!idxs.some((idx) => used.has(idx))) {
                    out.push(normalized);
                    idxs.forEach((idx) => used.add(idx));
                }
            }
        }
        i = Math.max(j, i + 1);
    }
    return out;
}

/**
 * Tables whose left column is [0]/[1]/[2]… (common in this write-up).
 */
function extractBracketIndexTable(lines, medianFont, pageWidth) {
    const list = lines || [];
    const tags = [];
    for (let i = 0; i < list.length; i += 1) {
        const l = list[i];
        const raw = String((l && l.text) || '').trim();
        const m = /^\[(\d+)\](?:\s+(.*))?$/.exec(raw);
        if (!l || !m) continue;
        tags.push({
            line: l,
            idx: l._idx != null ? l._idx : i,
            topY: l.topY,
            x: l.x,
            text: `[${m[1]}]`,
            inlineFate: (m[2] || '').trim(),
        });
    }
    tags.sort((a, b) => a.topY - b.topY);
    if (tags.length < 2) return null;

    const tagX = median(tags.map((t) => t.x));
    const rows = [];
    const sourceIndexes = [];
    for (const tag of tags) {
        let fate = tag.inlineFate;
        const fateLines = [];
        if (!fate) {
            for (let i = 0; i < list.length; i += 1) {
                const l = list[i];
                if (!l || !l.text || l === tag.line) continue;
                if (/^\[\d+\]/.test(String(l.text).trim())) continue;
                if (l.x < tagX + 18) continue;
                const dy = l.topY - tag.topY;
                // Fate text may sit slightly above or below the [n] marker
                if (dy < -medianFont * 2.4 || dy > medianFont * 3.0) continue;
                fateLines.push({ line: l, idx: l._idx != null ? l._idx : i });
            }
            fateLines.sort((a, b) => a.line.topY - b.line.topY || a.line.x - b.line.x);
            fate = fateLines.map((f) => f.line.text).join(' ').replace(/\s+/g, ' ').trim();
        }
        if (!fate) continue;
        rows.push([tag.text, fate]);
        sourceIndexes.push(tag.idx);
        fateLines.forEach((f) => sourceIndexes.push(f.idx));
    }
    if (rows.length < 2) return null;

    const firstTop = tags[0].topY;
    const headerBits = [];
    for (let i = 0; i < list.length; i += 1) {
        const l = list[i];
        if (!l || !l.text) continue;
        if (l.topY >= firstTop || firstTop - l.topY > medianFont * 5.5) continue;
        if (/order of operations/i.test(l.text)) continue;
        if (/^\[\d+\]/.test(String(l.text).trim())) continue;
        headerBits.push({ line: l, idx: l._idx != null ? l._idx : i });
    }
    headerBits.sort((a, b) => a.line.topY - b.line.topY || a.line.x - b.line.x);
    let leftHead = 'Blob index';
    let rightHead = 'Fate';
    const joinedHead = headerBits.map((h) => h.line.text).join(' ');
    if (/fate/i.test(joinedHead)) rightHead = 'Fate';
    if (/blob/i.test(joinedHead) || /index/i.test(joinedHead)) leftHead = 'Blob index';
    headerBits.forEach((h) => sourceIndexes.push(h.idx));

    return {
        headers: [leftHead, rightHead],
        rows,
        sourceIndexes: [...new Set(sourceIndexes.filter((n) => n != null && n >= 0))],
    };
}

function rowFromBand(band, medianFont, pageWidth) {
    const topY = band.reduce((s, l) => s + l.topY, 0) / band.length;
    const sourceIndexes = band.map((l) => l._idx).filter((n) => n != null);

    if (band.length >= 2) {
        const cells = band
            .slice()
            .sort((a, b) => a.x - b.x)
            .map((l) => ({ text: l.text, x: l.x }));
        return { topY, cells, sourceIndexes };
    }

    const line = band[0];
    const cells = splitLineIntoTableCells(line, medianFont, pageWidth);
    return { topY, cells, sourceIndexes };
}

function splitLineIntoTableCells(line, medianFont, pageWidth) {
    const items = Array.isArray(line.items) ? line.items.slice().sort((a, b) => a.x - b.x) : [];
    if (items.length < 2) {
        return [{ text: line.text, x: line.x }];
    }

    // Table gutters are often tighter than page multi-column gaps.
    const thresh = Math.max(8, Math.min(pageWidth * 0.02, medianFont * 0.95));
    const splitIndexes = [];
    for (let i = 1; i < items.length; i += 1) {
        const prev = items[i - 1];
        const cur = items[i];
        const gap = cur.x - (prev.x + (prev.width || 0));
        if (gap >= thresh) splitIndexes.push(i);
    }
    if (!splitIndexes.length) {
        return [{ text: line.text, x: line.x }];
    }

    const cuts = [0, ...splitIndexes, items.length];
    const cells = [];
    for (let c = 0; c < cuts.length - 1; c += 1) {
        const slice = items.slice(cuts[c], cuts[c + 1]);
        const text = joinTextItemsWithLinks(slice).replace(/ {2,}/g, ' ').trim();
        if (!text) continue;
        cells.push({ text, x: slice[0].x });
    }
    return cells.length >= 2 ? cells : [{ text: line.text, x: line.x }];
}

function normalizeTableRows(bandRows, pageWidth) {
    if (!bandRows || bandRows.length < 2) return null;

    const counts = bandRows.map((r) => r.cells.length);
    const modal = mostCommonNumber(counts.filter((n) => n >= 2));
    const colCount = Math.min(6, Math.max(2, modal || 2));

    let matrix;
    const consistent = counts.filter((n) => n === colCount).length >= Math.ceil(bandRows.length * 0.65);
    if (consistent) {
        // Trust per-row cell order when most rows share the same column count.
        // Avoids empty phantom columns when header cells are centered in their grid.
        matrix = bandRows.map((row) => {
            const cells = row.cells.slice().sort((a, b) => a.x - b.x);
            const cols = Array.from({ length: colCount }, () => '');
            for (let c = 0; c < colCount; c += 1) {
                cols[c] = cells[c] ? cells[c].text : '';
            }
            if (cells.length > colCount) {
                cols[colCount - 1] = cells.slice(colCount - 1).map((c) => c.text).join(' ');
            }
            return cols.map((t) => String(t || '').replace(/\s+/g, ' ').trim());
        });
    } else {
        const xs = bandRows
            .flatMap((r) => r.cells.map((c) => c.x))
            .sort((a, b) => a - b);
        const colStarts = clusterSortedValues(xs, Math.max(40, pageWidth * 0.08));
        const n = Math.min(6, Math.max(2, colStarts.length));
        if (n !== colStarts.length && colStarts.length > n) {
            // Keep widest-separated centers
            colStarts.length = n;
        }
        if (colStarts.length < 2) return null;
        matrix = bandRows.map((row) => {
            const cols = Array.from({ length: colStarts.length }, () => '');
            for (const cell of row.cells) {
                let best = 0;
                let bestDist = Infinity;
                for (let c = 0; c < colStarts.length; c += 1) {
                    const d = Math.abs(cell.x - colStarts[c]);
                    if (d < bestDist) {
                        bestDist = d;
                        best = c;
                    }
                }
                cols[best] = cols[best] ? `${cols[best]} ${cell.text}` : cell.text;
            }
            return cols.map((t) => String(t || '').replace(/\s+/g, ' ').trim());
        });
    }

    // Drop all-empty columns
    const width = matrix[0].length;
    const keep = [];
    for (let c = 0; c < width; c += 1) {
        if (matrix.some((row) => row[c])) keep.push(c);
    }
    if (keep.length < 2) return null;
    matrix = matrix.map((row) => keep.map((c) => row[c]));

    const avgLen = matrix.reduce((s, row) => s + row.reduce((a, c) => a + c.length, 0) / row.length, 0)
        / matrix.length;
    if (avgLen > 160) return null;

    const multi = matrix.filter((row) => row.filter(Boolean).length >= 2).length;
    if (multi < 2) return null;

    const headers = matrix[0];
    const rows = matrix.slice(1).filter((row) => row.some(Boolean));
    if (!rows.length) return null;

    const sourceIndexes = bandRows.flatMap((r) => r.sourceIndexes || []);
    return { headers, rows, sourceIndexes };
}

function mostCommonNumber(nums) {
    if (!nums.length) return 0;
    const votes = {};
    for (const n of nums) votes[n] = (votes[n] || 0) + 1;
    let best = nums[0];
    let bestN = 0;
    for (const [k, v] of Object.entries(votes)) {
        if (v > bestN) {
            bestN = v;
            best = Number(k);
        }
    }
    return best;
}

function clusterSortedValues(sorted, minGap) {
    if (!sorted.length) return [];
    const centers = [];
    let group = [sorted[0]];
    for (let i = 1; i < sorted.length; i += 1) {
        if (sorted[i] - group[group.length - 1] >= minGap) {
            centers.push(group.reduce((s, n) => s + n, 0) / group.length);
            group = [sorted[i]];
        } else {
            group.push(sorted[i]);
        }
    }
    centers.push(group.reduce((s, n) => s + n, 0) / group.length);
    return centers;
}

function looksLikeReferenceLine(text) {
    const t = String(text || '').trim();
    if (!t || t.length > 280) return false;
    if (/^\[.+\]\(https?:\/\/.+/i.test(t)) return true;
    // "Label — description" common in reference lists
    if (/^.+?\s+[—–]\s+\S/.test(t)) return true;
    if (/^.+?\s+-{1,2}\s+\S/.test(t) && t.split(/\s+/).length <= 22) return true;
    return false;
}

function stripOuterBold(text) {
    return String(text || '').replace(/^\*\*(.+)\*\*$/, '$1').trim();
}

function wrapBoldMd(text, bold) {
    const t = String(text || '').trim();
    if (!t) return t;
    if (/^Figure\s+S\d+/i.test(t.replace(/^[-•*]\s+/, ''))) return t;
    // Inline bold from joinTextItemsWithLinks — leave as-is
    if (/\*\*[^*]+\*\*/.test(t)) return t;
    if (!bold) return t;
    if (/^\*\*[\s\S]*\*\*$/.test(t)) return t;
    return `**${t.replace(/\*\*/g, '')}**`;
}

function isTextDividerLine(text) {
    const raw = String(text || '').trim();
    if (!raw) return false;
    const compact = raw.replace(/\s+/g, '');
    // --- / ___ / *** / ——— / ──── / mixed rule glyphs
    if (/^[-_*─━═―–—.]{3,}$/.test(compact)) return true;
    if (/^(?:[-–—_]|\.{2,}){3,}$/.test(compact)) return true;
    return false;
}

function paraLooksLikeList(text) {
    return /^([•\-\u2013\u2014*]|\d+[.)])\s+\S/.test(text);
}

function joinWrappedLines(lines) {
    if (!lines.length) return '';
    let out = lines[0].text;
    for (let i = 1; i < lines.length; i += 1) {
        const prev = lines[i - 1].text;
        const next = lines[i].text;
        const prevX = lines[i - 1].x;
        const nextX = lines[i].x;

        if (prevX != null && nextX != null && Math.abs(nextX - prevX) > 36) {
            out = `${out}\n\n${next}`;
            continue;
        }

        // Hyphenated wrap
        if (/[A-Za-z]-$/.test(prev) && /^[a-z]/.test(next)) {
            out = `${prev.replace(/-$/, '')}${next}`;
            continue;
        }
        out = `${out} ${next}`;
    }
    return out.replace(/\s+/g, ' ').trim();
}

function applyImageUrls(markdown, urls) {
    let out = String(markdown || '');
    for (let i = 0; i < urls.length; i += 1) {
        const url = urls[i];
        if (!url) continue;
        out = out.split(`{{IMAGE_${i + 1}}}`).join(url);
    }
    out = out.replace(/!?\[[^\]]*\]\(\{\{IMAGE_\d+\}\}\)/g, '');
    out = out.replace(/\{\{IMAGE_\d+\}\}/g, '');
    return out.replace(/\n{3,}/g, '\n\n').trim();
}

function toPlainUint8Array(pdfBuffer) {
    if (Buffer.isBuffer(pdfBuffer)) return new Uint8Array(pdfBuffer);
    if (pdfBuffer instanceof Uint8Array) {
        return Object.getPrototypeOf(pdfBuffer) === Uint8Array.prototype
            ? pdfBuffer
            : new Uint8Array(pdfBuffer);
    }
    return new Uint8Array(pdfBuffer);
}

function pickTitle(info, plainText, markdownParts, filename) {
    const metaTitle = info && (info.Title || info.title);
    if (typeof metaTitle === 'string' && metaTitle.trim() && metaTitle.trim().toLowerCase() !== 'untitled') {
        const cleaned = cleanTitleCandidate(metaTitle.trim());
        if (cleaned) return sanitizeTitle(cleaned);
    }

    // Prefer first heading from markdown
    for (const part of markdownParts || []) {
        const h = /^(#{1,3})\s+(.+)$/.exec(String(part || '').trim());
        if (h) {
            const cleaned = cleanTitleCandidate(h[2]);
            if (cleaned) return sanitizeTitle(cleaned);
        }
    }

    const lines = String(plainText || '')
        .split(/\n+/)
        .map((l) => l.trim())
        .filter((l) => l.length >= 3 && l.length <= 120 && !/^https?:\/\//i.test(l))
        .map(cleanTitleCandidate)
        .filter(Boolean);

    if (lines.length) return sanitizeTitle(lines[0]);

    if (filename) {
        const base = path.basename(String(filename), path.extname(filename));
        const cleaned = cleanTitleCandidate(base.trim().replace(/[_-]+/g, ' '));
        if (cleaned) return sanitizeTitle(cleaned);
    }
    return 'Imported PDF';
}

function cleanTitleCandidate(value) {
    let t = String(value || '').replace(/\s+/g, ' ').trim();
    t = t.replace(/\b(publishable\s+)?draft\b/ig, '').replace(/\s{2,}/g, ' ').trim();
    t = t.replace(/^[\-–—|:]+|[\-–—|:]+$/g, '').trim();
    if (t.length < 3) return '';
    if (/^(untitled|document|microsoft word)/i.test(t)) return '';
    return t;
}

function pickExcerpt(plainText, title) {
    const titleLower = String(title || '').trim().toLowerCase();
    let text = String(plainText || '').replace(/\s+/g, ' ').trim();
    if (titleLower && text.toLowerCase().startsWith(titleLower)) {
        text = text.slice(title.length).replace(/^[\s\-–—:|]+/, '').trim();
    }
    text = text
        .replace(/\bDate:\s*\[[^\]]*\]/gi, ' ')
        .replace(/\bTags?:\s*[^.]{0,160}/gi, ' ')
        .replace(/\bSample:\s*[^.]{0,120}/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!text) return 'Imported from PDF.';
    if (text.length <= 240) return text;
    const cut = text.slice(0, 240);
    const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
    if (lastStop > 80) return cut.slice(0, lastStop + 1).trim();
    return `${cut.trim()}...`;
}

function stripDuplicateTitleHeading(markdown, title) {
    const t = String(title || '').trim().toLowerCase();
    if (!t) return markdown;
    const parts = String(markdown || '').split(/\n\n+/);
    if (!parts.length) return markdown;
    const first = parts[0].trim();
    const h = /^(#{1,3})\s+(.+)$/.exec(first);
    if (h && h[2].trim().toLowerCase() === t) {
        return parts.slice(1).join('\n\n').trim();
    }
    if (first.toLowerCase() === t) {
        return parts.slice(1).join('\n\n').trim();
    }
    return markdown;
}

function sanitizeTitle(value) {
    return String(value || '')
        .replace(/\s+/g, ' ')
        .replace(/[^\w\s\-.,:!?'"()&/]/g, '')
        .trim()
        .slice(0, 100) || 'Imported PDF';
}

function medianFontSize(items) {
    return median(items.map((i) => i.fontSize).filter((n) => n > 0)) || 12;
}

function median(nums) {
    if (!nums || !nums.length) return 0;
    const sorted = nums.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

module.exports = {
    pdfToBlogContent,
    applyImageUrls,
    polishExtractedMarkdown,
    isTextDividerLine,
    isHorizontalRuleSize,
    looksLikeReferenceLine,
    formatGfmTable,
    extractTablesFromLines,
    detectIndentMargins,
    isVisualListLine,
    MAX_PAGES,
    // test helpers
    joinTextItemsWithSpaces,
    shouldInferSpace,
    shouldJoinParagraphContinuation,
    mergeOrphanParagraphContinuations,
    markBoldTextItems,
    joinTextItemsWithLinks,
    polishInlineMarkdown,
    renumberOrderedListsInMarkdown,
};
