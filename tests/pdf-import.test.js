const {
    applyImageUrls,
    polishExtractedMarkdown,
    isTextDividerLine,
    isHorizontalRuleSize,
} = require('../lib/pdf-import');

describe('pdf-import helpers', () => {
    it('applies image URL placeholders in order', () => {
        const md = 'A\n\n![one]({{IMAGE_1}})\n\nB\n\n![two]({{IMAGE_2}})';
        const out = applyImageUrls(md, ['/uploads/a.webp', '/uploads/b.webp']);
        expect(out).toContain('![one](/uploads/a.webp)');
        expect(out).toContain('![two](/uploads/b.webp)');
        expect(out).not.toMatch(/\{\{IMAGE_/);
    });

    it('drops broken image placeholders', () => {
        const out = applyImageUrls('Before ![x]({{IMAGE_1}}) after', ['']);
        expect(out).not.toMatch(/\{\{IMAGE_/);
        expect(out).not.toMatch(/!\[x\]/);
        expect(out).toMatch(/Before/);
        expect(out).toMatch(/after/);
    });

    it('polishes glued punctuation and duplicate paragraphs', () => {
        const out = polishExtractedMarkdown('Hello.World\n\nSame\n\nSame\n\nLabel:Value');
        expect(out).toContain('Hello. World');
        expect(out).toContain('Label: Value');
        expect(out.match(/Same/g)).toHaveLength(1);
    });

    it('detects text and geometry divider lines', () => {
        expect(isTextDividerLine('----------')).toBe(true);
        expect(isTextDividerLine('___ ___ ___')).toBe(true);
        expect(isTextDividerLine('────')).toBe(true);
        expect(isTextDividerLine('Not a divider')).toBe(false);
        // Hairlines must be near full-bleed; short underlines / table grids are rejected
        expect(isHorizontalRuleSize(480, 1.2, 612, 792)).toBe(true);
        expect(isHorizontalRuleSize(200, 1.2, 612, 792)).toBe(false);
        expect(isHorizontalRuleSize(40, 1.5, 612, 792)).toBe(false);
        expect(isHorizontalRuleSize(400, 80, 612, 792)).toBe(false);
    });

    it('collapses stacked markdown rules', () => {
        const out = polishExtractedMarkdown('A\n\n---\n\n---\n\nB');
        expect(out).toBe('A\n\n---\n\nB');
    });

    it('formats GFM tables from headers and rows', () => {
        const { formatGfmTable } = require('../lib/pdf-import');
        const md = formatGfmTable(['Behavior', 'Technique'], [
            ['PowerShell loader', 'T1059.001'],
        ]);
        expect(md).toContain('| Behavior | Technique |');
        expect(md).toContain('| --- | --- |');
        expect(md).toContain('| PowerShell loader | T1059.001 |');
    });

    it('recognizes reference-style lines', () => {
        const { looksLikeReferenceLine } = require('../lib/pdf-import');
        expect(looksLikeReferenceLine('Huntress — XWorm malware overview')).toBe(true);
        expect(looksLikeReferenceLine('[Fortinet — deep dive](https://example.com/x)')).toBe(true);
        expect(looksLikeReferenceLine('Just a normal sentence about malware analysis.')).toBe(false);
    });

    it('joins PDF paragraph wrap continuations', () => {
        const {
            shouldJoinParagraphContinuation,
            mergeOrphanParagraphContinuations,
            polishExtractedMarkdown,
        } = require('../lib/pdf-import');
        expect(shouldJoinParagraphContinuation('and prefer a', 'full OS reinstall.')).toBe(true);
        expect(shouldJoinParagraphContinuation('attempt to access operator', 'panels, or "hack back."')).toBe(true);
        expect(shouldJoinParagraphContinuation('First sentence ends here.', 'Second sentence starts.')).toBe(false);

        const merged = mergeOrphanParagraphContinuations([
            'reset passwords from a clean device, revoke sessions/tokens, and prefer a',
            'full OS reinstall.',
        ]);
        expect(merged).toHaveLength(1);
        expect(merged[0]).toContain('prefer a full OS reinstall.');

        const polished = polishExtractedMarkdown(
            'and prefer a\n\nfull OS reinstall.\n\nDo not connect.'
        );
        expect(polished).toContain('prefer a full OS reinstall.');
    });

    it('marks secondary fonts at the same size as bold and emits markdown', () => {
        const { markBoldTextItems, joinTextItemsWithLinks } = require('../lib/pdf-import');
        const items = [
            { str: 'Verdict:', x: 0, fontSize: 11, fontFamily: 'serif', fontName: 'g_d0_f2', width: 40 },
            { str: ' ', x: 40, fontSize: 11, fontFamily: 'serif', fontName: 'g_d0_f2', width: 3 },
            { str: 'Malware. Rest of sentence.', x: 43, fontSize: 11, fontFamily: 'serif', fontName: 'g_d0_f3', width: 160 },
            { str: ' in the ', x: 203, fontSize: 11, fontFamily: 'serif', fontName: 'g_d0_f3', width: 30 },
            { str: 'Windows release zip', x: 233, fontSize: 11, fontFamily: 'serif', fontName: 'g_d0_f2', width: 90 },
            { str: ' today', x: 323, fontSize: 11, fontFamily: 'serif', fontName: 'g_d0_f3', width: 30 },
        ];
        markBoldTextItems(items);
        expect(items[0].bold).toBe(true);
        expect(items[2].bold).toBe(false);
        expect(items[4].bold).toBe(true);
        const md = joinTextItemsWithLinks(items);
        expect(md).toContain('**Verdict:**');
        expect(md).toContain('**Windows release zip**');
        expect(md).not.toMatch(/\*\*Malware/);
    });

    it('polishes spacing, ordered lists, and figure captions', () => {
        const {
            polishInlineMarkdown,
            renumberOrderedListsInMarkdown,
            polishExtractedMarkdown,
        } = require('../lib/pdf-import');
        expect(polishInlineMarkdown('The **2.4 Windows release** , however')).toBe(
            'The **2.4 Windows release**, however'
        );
        expect(polishInlineMarkdown('- **Figure S05 — Notes**')).toBe('- Figure S05 — Notes');
        const numbered = renumberOrderedListsInMarkdown('1. Alpha\n\n1. Beta\n\n1. Gamma');
        expect(numbered).toBe('1. Alpha\n\n2. Beta\n\n3. Gamma');
        const merged = polishExtractedMarkdown(
            'run TrafficerMC\n\n2.4 (or recovered stages) on a PC.'
        );
        expect(merged).toContain('TrafficerMC 2.4 (or recovered stages)');
    });

    it('detects visually indented PDF bullets without a dash character', () => {
        const { detectIndentMargins, isVisualListLine } = require('../lib/pdf-import');
        const lines = [
            { text: 'Network', x: 57, fontSize: 12 },
            { text: 'powershell-Windows.camdvr.org', x: 84, fontSize: 10 },
            { text: 'Port 777/tcp', x: 84, fontSize: 10 },
            { text: 'Host', x: 57, fontSize: 12 },
            { text: 'Scheduled task: OneNote-startup', x: 84, fontSize: 10 },
        ];
        const margins = detectIndentMargins(lines, 10);
        expect(margins.listX).toBe(84);
        expect(isVisualListLine(lines[1], margins, 10)).toBe(true);
        expect(isVisualListLine(lines[0], margins, 10)).toBe(false);
    });
});
