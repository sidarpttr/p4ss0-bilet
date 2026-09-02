/**
 * Ağ ve tarayıcı gerektirmeyen duman testi:
 *   node test/smoke.js
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');

const { parse } = require('../src/cli/args');
const Settings = require('../src/config/Settings');
const TimeUtils = require('../src/utils/TimeUtils');
const JwtUtils = require('../src/utils/JwtUtils');
const PassoClient = require('../src/core/PassoClient');
const { PassoError, EXIT_CODES } = require('../src/core/errors');
const PassoApiClient = require('../src/api/PassoApiClient');

let passed = 0;
const pending = [];

function test(name, fn) {
    pending.push(async () => {
        try { await fn(); process.stdout.write(`  ✓ ${name}\n`); passed++; }
        catch (e) { process.stdout.write(`  ✗ ${name}\n    ${e.message}\n`); process.exitCode = 1; }
    });
}

test('argüman ayrıştırma: --key value, --key=value, --no-key, kısa bayrak', () => {
    const r = parse(['al', '--event', '123', '--seats=2', '--dry-run', '--no-clock-sync', '-t', 'Trabzonspor']);
    assert.strictEqual(r.command, 'al');
    assert.strictEqual(r.flags.event, '123');
    assert.strictEqual(r.flags.seats, '2');
    assert.strictEqual(r.flags['dry-run'], true);
    assert.strictEqual(r.flags['clock-sync'], false);
    assert.strictEqual(r.flags.team, 'Trabzonspor');
});

test('argüman ayrıştırma: boolean bayrak sonraki kelimeyi yutmaz', () => {
    const r = parse(['--dry-run', 'al']);
    assert.strictEqual(r.command, 'al');
    assert.strictEqual(r.flags['dry-run'], true);
});

test('zaman çözümleme: tam tarih', () => {
    const r = TimeUtils.resolveTarget('17.05.2026 12:00:00');
    assert.strictEqual(r.moment.format('DD.MM.YYYY HH:mm:ss'), '17.05.2026 12:00:00');
});

test('zaman çözümleme: sadece saat geçmişteyse yarına kayar', () => {
    const now = require('moment')('17.05.2026 15:00:00', 'DD.MM.YYYY HH:mm:ss');
    const r = TimeUtils.resolveTarget('12:00', now);
    assert.strictEqual(r.assumedTomorrow, true);
    assert.strictEqual(r.moment.format('DD.MM.YYYY HH:mm:ss'), '18.05.2026 12:00:00');
});

test('zaman çözümleme: geçersiz girdi null döner', () => {
    assert.strictEqual(TimeUtils.resolveTarget('yarın öğlen'), null);
});

test('süre ayrıştırma', () => {
    assert.strictEqual(TimeUtils.parseDuration('90s'), 90000);
    assert.strictEqual(TimeUtils.parseDuration('5m'), 300000);
    assert.strictEqual(TimeUtils.parseDuration('2h'), 7200000);
    assert.strictEqual(TimeUtils.parseDuration('120'), 120000);
    assert.strictEqual(TimeUtils.parseDuration('abc'), null);
});

test('türkçe duyarsız arama katlaması', () => {
    assert.strictEqual(TimeUtils.fold('Beşiktaş'), 'besiktas');
    assert.ok(TimeUtils.fold('Fenerbahçe A.Ş.').includes('fenerbahce'));
});

test('ayarlar: varsayılan → dosya → env → bayrak önceliği', () => {
    const file = path.join(os.tmpdir(), `passo-test-${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify({ seats: 3, genreId: '999' }));
    process.env.PASSO_GENRE_ID = '777';

    const s = Settings.load(file, { seats: 5 });
    assert.strictEqual(s.get('seats'), 5);        // bayrak kazanır
    assert.strictEqual(s.get('genreId'), '777');  // env dosyayı ezer

    delete process.env.PASSO_GENRE_ID;
    const s2 = Settings.load(file);
    assert.strictEqual(s2.get('seats'), 3);       // dosya
    assert.strictEqual(s2.get('warmupSec'), 60);  // varsayılan
    fs.unlinkSync(file);
});

test('ayarlar: kayıt sadece varsayılandan sapanları yazar', () => {
    const file = path.join(os.tmpdir(), `passo-test-${Date.now()}-2.json`);
    const s = Settings.load(file);
    s.save({ seats: 2 });
    const written = JSON.parse(fs.readFileSync(file, 'utf-8'));
    assert.deepStrictEqual(Object.keys(written), ['seats']);
    assert.strictEqual(written.seats, 2);
    fs.unlinkSync(file);
});

test('ayarlar: bilinmeyen anahtar reddedilir', () => {
    const s = Settings.load(path.join(os.tmpdir(), 'yok.json'));
    assert.strictEqual(s.set('bilinmeyen', 1), false);
});

test('hata kodları çıkış koduna eşlenir', () => {
    assert.strictEqual(new PassoError('AUTH_REQUIRED', 'x').exitCode, EXIT_CODES.AUTH_REQUIRED);
    assert.strictEqual(new PassoError('NO_STOCK', 'x').exitCode, 5);
    assert.strictEqual(new PassoError('SAÇMA', 'x').code, 'GENERIC');
});

test('API: bilet adedi gövdeye gerçekten yazılır', () => {
    let captured = null;
    const fake = { fetch: (url, method, body) => { captured = { url, body }; return { status: 200, data: {} }; } };
    const api = new PassoApiClient(fake, { baseUrl: 'http://x' });
    api.addBestSeatsToBasket('e1', 'b1', 'c1', 'v1', 3);
    assert.strictEqual(captured.body.variantCount[0].count, 3);
    assert.strictEqual(captured.body.variantCount[0].seatCategoryVariantId, 'v1');
});

test('API: genre id ve sayfalama parametreleri geçer', () => {
    let captured = null;
    const fake = { fetch: (url, method, body) => { captured = body; return { status: 200, data: {} }; } };
    const api = new PassoApiClient(fake, { genreId: '4615' });
    api.getAllEvents({ from: 50, size: 50, genreId: '123' });
    assert.deepStrictEqual(captured, { GenreId: '123', from: 50, size: 50 });
});

test('JWT ömrü okunur', () => {
    const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
    const token = `x.${payload}.y`;
    const left = JwtUtils.secondsLeft(token);
    assert.ok(left > 3500 && left <= 3600, `beklenmeyen ömür: ${left}`);
    assert.strictEqual(JwtUtils.secondsLeft('opak-token'), null);
});

test('istemci: saat düzeltmesi now() üzerine uygulanır', () => {
    const c = new PassoClient({ clockSync: false });
    const before = c.now().valueOf();
    c.clockOffsetMs = 5000;
    assert.ok(c.now().valueOf() - before >= 4900);
});

test('istemci: iptal sinyali ABORTED hatası fırlatır', () => {
    const c = new PassoClient();
    const ac = new AbortController();
    ac.abort();
    assert.throws(() => c._checkAbort(ac.signal), e => e.code === 'ABORTED');
});

test('istemci: hedefsiz resolveEvent kullanım hatası verir', async () => {
    const c = new PassoClient();
    await assert.rejects(() => c.resolveEvent({}), e => e.code === 'USAGE');
});

test('cli: hedefsiz "al" kullanım hatası (çıkış 2) verir', async () => {
    const { main } = require('../src/cli');
    const code = await main(['al', '--at', '12:00', '--json']);
    assert.strictEqual(code, EXIT_CODES.USAGE);
});

test('cli: bilinmeyen komut çıkış 2 verir', async () => {
    const { main } = require('../src/cli');
    assert.strictEqual(await main(['saçmalık']), EXIT_CODES.USAGE);
});

(async () => {
    for (const t of pending) await t();
    process.stdout.write(`\n${passed}/${pending.length} test geçti.\n`);
})();
