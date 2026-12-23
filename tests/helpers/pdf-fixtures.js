/**
 * Build deterministic PDF fixtures for import tests (Node only).
 */
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const sharp = require('sharp');

async function makeSolidPng(width, height, color) {
    return sharp({
        create: {
            width,
            height,
            channels: 3,
            background: color,
        },
    })
        .png()
        .toBuffer();
}

/**
 * Single-column blog-like PDF: title, heading, paragraphs, list, embedded image mid-content.
 */
async function buildBlogStylePdf() {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([612, 792]);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdf.embedFont(StandardFonts.HelveticaBold);

    const title = 'How to Harden a Linux Server';
    page.drawText(title, {
        x: 72,
        y: 720,
        size: 22,
        font: fontBold,
        color: rgb(0.1, 0.1, 0.1),
    });

    page.drawText('A practical checklist for VPS operators.', {
        x: 72,
        y: 690,
        size: 12,
        font,
        color: rgb(0.2, 0.2, 0.2),
    });

    page.drawText('1. Update packages', {
        x: 72,
        y: 650,
        size: 16,
        font: fontBold,
        color: rgb(0.1, 0.1, 0.1),
    });

    const para1 = 'Keep the operating system current. Run apt update and apt upgrade regularly,';
    const para1b = 'and reboot when the kernel changes.';
    page.drawText(para1, { x: 72, y: 620, size: 11, font, color: rgb(0.15, 0.15, 0.15) });
    page.drawText(para1b, { x: 72, y: 604, size: 11, font, color: rgb(0.15, 0.15, 0.15) });

    const png = await makeSolidPng(320, 180, { r: 40, g: 120, b: 200 });
    const image = await pdf.embedPng(png);
    page.drawImage(image, {
        x: 72,
        y: 400,
        width: 320,
        height: 180,
    });

    page.drawText('2. Firewall rules', {
        x: 72,
        y: 370,
        size: 16,
        font: fontBold,
        color: rgb(0.1, 0.1, 0.1),
    });

    page.drawText('Allow only what you need:', {
        x: 72,
        y: 340,
        size: 11,
        font,
        color: rgb(0.15, 0.15, 0.15),
    });
    page.drawText('- SSH on a non-default port', {
        x: 84,
        y: 320,
        size: 11,
        font,
        color: rgb(0.15, 0.15, 0.15),
    });
    page.drawText('- HTTPS for public services', {
        x: 84,
        y: 304,
        size: 11,
        font,
        color: rgb(0.15, 0.15, 0.15),
    });
    page.drawText('- Deny everything else by default', {
        x: 84,
        y: 288,
        size: 11,
        font,
        color: rgb(0.15, 0.15, 0.15),
    });

    page.drawText('After hardening, verify with an external port scan.', {
        x: 72,
        y: 250,
        size: 11,
        font,
        color: rgb(0.15, 0.15, 0.15),
    });

    pdf.setTitle(title);
    return Buffer.from(await pdf.save());
}

/**
 * Two-column page used to assert columns are not merged sideways.
 */
async function buildTwoColumnPdf() {
    const pdf = await PDFDocument.create();
    const page = pdf.addPage([612, 792]);
    const font = await pdf.embedFont(StandardFonts.Helvetica);

    // Left column
    page.drawText('Left column sentence one starts here', {
        x: 50, y: 700, size: 10, font,
    });
    page.drawText('Left column sentence two continues below', {
        x: 50, y: 680, size: 10, font,
    });
    page.drawText('Left column sentence three wraps neatly', {
        x: 50, y: 660, size: 10, font,
    });

    // Right column (same Y band)
    page.drawText('Right column alpha appears opposite', {
        x: 320, y: 700, size: 10, font,
    });
    page.drawText('Right column beta should follow alpha', {
        x: 320, y: 680, size: 10, font,
    });
    page.drawText('Right column gamma finishes the side', {
        x: 320, y: 660, size: 10, font,
    });

    pdf.setTitle('Two Column Sample');
    return Buffer.from(await pdf.save());
}

module.exports = {
    buildBlogStylePdf,
    buildTwoColumnPdf,
    makeSolidPng,
};
