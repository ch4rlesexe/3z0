/** "Chrome on Windows" for people reading a list of devices or an email. Not for logic: the header is easily faked. */

// Order matters: Edge, Opera and Samsung Internet also say "Chrome", and Chrome also says "Safari".
const BROWSERS = [
    [/\bEdg(?:e|A|iOS)?\//, 'Edge'],
    [/\b(?:OPR|Opera)\//, 'Opera'],
    [/\bSamsungBrowser\//, 'Samsung Internet'],
    [/\b(?:Firefox|FxiOS)\//, 'Firefox'],
    [/\b(?:Chrome|CriOS|Chromium)\//, 'Chrome'],
    [/\bVersion\/[\d.]+ .*Safari\//, 'Safari'],
];
const SYSTEMS = [
    [/\biPhone\b/, 'iPhone'],
    [/\biPad\b/, 'iPad'],
    [/\bAndroid\b/, 'Android'],
    [/\bCrOS\b/, 'ChromeOS'],
    [/\bWindows\b/, 'Windows'],
    [/\bMac OS X\b|\bMacintosh\b/, 'Mac'],
    [/\bLinux\b/, 'Linux'],
];

function describeUserAgent(userAgent) {
    const text = String(userAgent || '').slice(0, 512);
    const match = (list) => (list.find(([pattern]) => pattern.test(text)) || [])[1];
    const browser = match(BROWSERS);
    const system = match(SYSTEMS);
    if (browser && system) return `${browser} on ${system}`;
    return browser || system || 'Unknown browser';
}

module.exports = { describeUserAgent };
