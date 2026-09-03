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

test('API: HTTP 200 + isError başarı sayılmaz', () => {
    const { isSuccess, errorMessage } = PassoApiClient;

    // Passo'nun gerçek hata zarfı — hız sınırı yanıtından birebir alındı.
    const hata = { status: 200, data: {
        totalItemCount: 0, isError: true, resultCode: 20394,
        message: 'Refresh token limitine ulaşıldı.',
        userFriendlyMsg: 'Refresh token limitine ulaşıldı.',
    }};
    assert.strictEqual(isSuccess(hata), false, 'isError:true asla başarı olmamalı');
    assert.ok(/limitine/.test(errorMessage(hata)), 'kullanıcıya gerçek mesaj gösterilmeli');

    // Eski kontrol (`!data.error`) bunların HEPSİNİ başarı sayıyordu.
    assert.strictEqual(isSuccess({ status: 200, data: { isError: true } }), false);
    assert.strictEqual(isSuccess({ status: 200, data: { resultCode: 500 } }), false);
    assert.strictEqual(isSuccess({ status: 200, data: '<html>Just a moment</html>' }), false);
    assert.strictEqual(isSuccess({ status: 401, data: {} }), false);

    // Gerçek başarı
    assert.strictEqual(isSuccess({ status: 200, data: { isError: false, value: { basketId: 'x' } } }), true);
    assert.strictEqual(isSuccess({ status: 200, data: { resultCode: 0, value: {} } }), true);
});

test('API: koltuk haritası akışı doğru gövdeyi gönderir', async () => {
    let captured = null;
    const fake = { fetch: (url, method, body) => { captured = { url, method, body }; return { status: 200, data: {} }; } };
    const api = new PassoApiClient(fake, { baseUrl: 'http://x' });

    // Gerçek istekten birebir alınan alan adları (tanı detay çıktısı).
    await api.addSeatToBasket({
        seatId: 491464108, seatClassId: 117, blockId: 233336,
        seatCategoryId: 14371431, seatCategoryVariantId: 9947611, eventId: 12736320,
    });

    assert.ok(/addseattobasket$/.test(captured.url), `beklenmeyen url: ${captured.url}`);
    assert.strictEqual(captured.method, 'POST');
    assert.deepStrictEqual(captured.body, {
        seatId: 491464108,
        seatClassId: 117,
        blockId: 233336,
        seatCategoryVariantId: 9947611,
        seatCategoryTicketTypeId: 100,
        seatCategoryId: 14371431,
        channelGroupId: 58657,
        DiscountIntegrationId: null,
        eventId: 12736320,
    });
});

test('API: getSeats blok ve kategoriyi sorguya koyar', async () => {
    let captured = null;
    const fake = { fetch: (url) => { captured = url; return { status: 200, data: {} }; } };
    const api = new PassoApiClient(fake, { baseUrl: 'http://x' });

    await api.getSeats(12736320, 14371431, 233336);
    assert.ok(/eventId=12736320/.test(captured));
    assert.ok(/seatCategoryId=14371431/.test(captured));
    assert.ok(/blockId=233336/.test(captured));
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
    // kullanıcının gerçek ayar dosyasından etkilenmesin
    const empty = path.join(os.tmpdir(), `passo-test-empty-${Date.now()}.json`);
    const code = await main(['al', '--at', '12:00', '--json', '--config', empty]);
    assert.strictEqual(code, EXIT_CODES.USAGE);
});

test('cli: bilinmeyen komut çıkış 2 verir', async () => {
    const { main } = require('../src/cli');
    assert.strictEqual(await main(['saçmalık']), EXIT_CODES.USAGE);
});

const TokenRefresher = require('../src/core/TokenRefresher');
const { extractSession, PLACEHOLDERS } = TokenRefresher;

// exp'i verilen saniye sonrasına kurulmuş sahte JWT
function jwt(secondsFromNow) {
    const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + secondsFromNow })).toString('base64url');
    return `hdr.${payload}.imza`;
}

test('refresh: yanıt gövdesindeki token alan adından bağımsız bulunur', () => {
    const token = jwt(3600);
    const iso = new Date(Date.now() + 3600 * 1000).toISOString();
    const found = extractSession({ value: { accessToken: token, refreshToken: 'r'.repeat(40), expireTokenDate: iso } });
    assert.strictEqual(found.token, token);
    assert.strictEqual(found.refresh, 'r'.repeat(40));
    // Son kullanma her zaman mutlak epoch ms'e normalize edilir.
    assert.strictEqual(found.expire, new Date(iso).getTime());
});

test('son kullanma: süre ile mutlak damga karıştırılmaz', () => {
    const now = Date.now();

    // Passo yenileme yanıtında SÜRE dönüyor ("19"), localStorage'da mutlak damga.
    // Bunu ayırt etmemek storage_expire_token_date'i "19" yapıp ömrü öldürüyordu.
    const sure = extractSession({ value: { token: 'T'.repeat(40), expiresIn: 19 } }).expire;
    assert.ok(sure > now + 18 * 60000 && sure < now + 20 * 60000, `19 dakika bekleniyordu, gelen: ${sure}`);

    const damga = extractSession({ value: { token: 'T'.repeat(40), expireTokenDate: now + 600000 } }).expire;
    assert.strictEqual(damga, now + 600000, 'mutlak damga olduğu gibi korunmalı');

    // Anlamsız değerler yazılmamalı — bozuk damga ömrü okunamaz hale getiriyor.
    for (const cop of ['saçmalık', 0, -5, 99999999999999999]) {
        const r = extractSession({ value: { token: 'T'.repeat(40), expireDate: cop } });
        assert.strictEqual(r.expire, null, `çöp değer yazılmamalıydı: ${cop}`);
    }
});

test('hız sınırı: sunucunun verdiği saatten önce tekrar denenmez', async () => {
    const r = new TokenRefresher();
    r.recipe = null;
    r.recipe = { url: 'https://x/refreshtoken', method: 'POST', bodyTemplate: '{}', headers: {} };
    r.known = { token: 'T'.repeat(40), refresh: 'R'.repeat(36), expire: null };

    const yarin = TimeUtils.now().add(5, 'minutes');
    let istek = 0;
    r.page = {
        isClosed: () => false, url: () => 'https://www.passo.com.tr/', goto: async () => {},
        evaluate: async (fn) => {
            if (fn.length === 4) {
                istek++;
                return { status: 401, data: { isError: true, resultCode: 20394,
                    message: `Refresh token limitine ulaşıldı. ${yarin.format('DD.MM.YYYY HH:mm:ss')} kadar beklemelisiniz.` } };
            }
            return { token: 'T'.repeat(40), refresh: 'R'.repeat(36), expire: null };
        },
    };

    const ilk = await r.refresh();
    assert.strictEqual(ilk.rateLimited, true, 'hız sınırı tanınmalı');
    assert.ok(r.renewAvailableIn() > 240, `beklenmeyen bekleme: ${r.renewAvailableIn()}`);

    // İkinci deneme sunucuya HİÇ gitmemeli — boşuna istek pencereyi uzatabilir.
    const ikinci = await r.refresh();
    assert.strictEqual(istek, 1, 'sınırdayken sunucuya yeni istek atılmamalı');
    assert.strictEqual(ikinci.rateLimited, true);
});

test('hız sınırı: sınırdayken yenileme gerekli sayılmaz', () => {
    const g = guardWith({ refresh: 'r'.repeat(40) });
    runtimeConfig.AUTH_TOKEN = 'opak-passo-tokeni';
    g.refresher.known.expire = new Date(Date.now() + 60 * 1000).toISOString();  // ömür bitmek üzere

    assert.strictEqual(g.needsRenew(), true, 'normalde yenilenmeli');

    g.refresher.renewNotBefore = TimeUtils.now().add(3, 'minutes');
    assert.strictEqual(g.needsRenew(), false, 'sınırdayken denemek boşuna');
});

test('yenileme: ömür bilinmiyorsa yenileme susmaz', () => {
    const g = guardWith({ refresh: 'r'.repeat(40) });
    runtimeConfig.AUTH_TOKEN = 'opak-passo-tokeni';
    g.refresher.known.expire = '19';        // bozuk damga: ömür okunamıyor

    assert.strictEqual(g.secondsLeft(), null, 'ömür gerçekten okunamamalı');
    assert.strictEqual(g.needsRenew(), true, 'ömür bilinmiyorken yenileme durmamalı');

    g.lastRenewAt = TimeUtils.now();
    assert.strictEqual(g.needsRenew(), false, 'az önce yenilendiyse tekrar gerekmez');
});

test('refresh: refresh alanı access token sanılmaz', () => {
    const access = jwt(3600);
    const refresh = jwt(86400);          // refresh de JWT olabilir, ömrü daha uzun
    const found = extractSession({ data: { token: access, refresh_token: refresh } });
    assert.strictEqual(found.token, access, 'uzun ömürlü refresh, access yerine geçmemeli');
    assert.strictEqual(found.refresh, refresh);
});

test('refresh: opak (JWT olmayan) passo tokeni de bulunur', () => {
    // Passo'nun gerçek biçimi: 184 karakterlik base64, nokta yok.
    const opak = 'DHZHUMUdA8HUDTlgRWfY+jQbYbdvt1' + 'x'.repeat(154);
    const found = extractSession({
        value: {
            token: opak,
            refreshToken: '7f3c1a9e-2b4d-4c8f-9e1a-6d5b3c2a1f0e',
            expireTokenDate: 1788388868789,          // epoch ms, SAYI
        },
    });

    assert.strictEqual(found.token, opak, 'JWT olmayan token da yakalanmalı');
    assert.strictEqual(found.refresh, '7f3c1a9e-2b4d-4c8f-9e1a-6d5b3c2a1f0e');
    assert.strictEqual(found.expire, 1788388868789, 'sayı olan son kullanma tarihi kaçmamalı');
});

test('refresh: kısa "token" alanları yanlış pozitif üretmez', () => {
    const found = extractSession({ value: { token: 'abc', csrfToken: '12345', userId: 5 } });
    assert.strictEqual(found.token, null, '32 karakterden kısa değerler token sayılmamalı');
});

test('refresh: tokensiz yanıt sessizce boş döner', () => {
    assert.deepStrictEqual(extractSession({ value: { userId: 5 } }), { token: null, refresh: null, expire: null });
    assert.deepStrictEqual(extractSession('düz metin'), {});
});

test('refresh: maskelenmemiş tarif diske yazılmaz', () => {
    const secret = 'S'.repeat(80);
    assert.strictEqual(
        TokenRefresher.isMasked({ bodyTemplate: `{"refreshToken":"${secret}"}`, headers: {} }),
        false, 'ham refresh token taşıyan tarif güvenli sayılmamalı'
    );
    assert.strictEqual(
        TokenRefresher.isMasked({ bodyTemplate: `{"refreshToken":"${PLACEHOLDERS.refresh}"}`, headers: { accept: 'application/json' } }),
        true
    );
    assert.strictEqual(
        TokenRefresher.isMasked({ bodyTemplate: null, headers: { authorization: `Bearer ${jwt(60)}` } }),
        false, 'headerdaki ham JWT de yakalanmalı'
    );
});

test('refresh: tarif yokken renew çalışmaz, patlamaz', async () => {
    const r = new TokenRefresher();
    r.recipe = null;              // diskteki gerçek tarif testi kirletmesin
    const res = await r.refresh();
    assert.strictEqual(res.ok, false);
    assert.ok(/tarif/.test(res.error), `beklenmeyen hata: ${res.error}`);
    assert.strictEqual(r.canRefresh(), false);
});

// localStorage'ı belirli sayıda kez reddeden sahte sayfa
function fakePage({ failTimes = 0, error = 'boom', url = 'about:blank', value = { token: 't', refresh: 'r', expire: null } } = {}) {
    const p = {
        gotoCount: 0,
        evalCount: 0,
        isClosed: () => false,
        url: () => url,
        goto: async () => { p.gotoCount++; },
        evaluate: async () => {
            p.evalCount++;
            if (p.evalCount <= failTimes) throw new Error(error);
            return value;
        },
    };
    return p;
}

test('gözlem: text/plain dönen refresh yanıtı da yakalanır', async () => {
    const r = new TokenRefresher();
    r.recipe = null;              // diskteki gerçek tarif testi kirletmesin
    r.known = { token: null, refresh: 'R'.repeat(40), expire: null };
    r.saveRecipe = (recipe) => { r.recipe = recipe; return true; };   // diske yazma

    const yeni = jwt(3600);
    await r._observe({
        status: () => 200,
        headers: () => ({ 'content-type': 'text/plain; charset=utf-8' }),
        text: async () => JSON.stringify({ value: { token: yeni, refreshToken: 'Y'.repeat(40) } }),
        request: () => ({
            url: () => 'https://ticketingweb.passo.com.tr/api/passoweb/RefreshToken',
            method: () => 'POST',
            postData: () => JSON.stringify({ refreshToken: 'R'.repeat(40) }),
            headers: () => ({ 'content-type': 'text/plain' }),
        }),
    });

    assert.ok(r.hasRecipe(), 'text/plain yanıt content-type yüzünden kaçırılmamalı');
    assert.strictEqual(r.recipe.score, 2, 'gövde refresh token taşıyor: kesin eşleşme');
    assert.ok(r.recipe.bodyTemplate.includes(PLACEHOLDERS.refresh), 'refresh token maskelenmeli');
});

test('gözlem: login çağrısı tarif sanılmaz (şifre diske yazılmamalı)', async () => {
    const r = new TokenRefresher();
    r.recipe = null;              // diskteki gerçek tarif testi kirletmesin
    r.known = { token: null, refresh: null, expire: null };
    r.saveRecipe = (recipe) => { r.recipe = recipe; return true; };

    await r._observe({
        status: () => 200,
        headers: () => ({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify({ value: { token: jwt(3600), refreshToken: 'Y'.repeat(40) } }),
        request: () => ({
            url: () => 'https://x/api/passoweb/login',
            method: () => 'POST',
            postData: () => JSON.stringify({ email: 'a@b.c', password: 'GizliSifre123!' }),
            headers: () => ({}),
        }),
    });

    assert.strictEqual(r.hasRecipe(), false, 'login gövdesi asla tarif olmamalı');
});

test('gözlem: refresh token bilinmezken bile yakalanır ve maskelenir', async () => {
    const r = new TokenRefresher();
    r.recipe = null;              // diskteki gerçek tarif testi kirletmesin
    r.known = { token: null, refresh: null, expire: null };   // ilk yükleme: storage okunamadı
    r.saveRecipe = (recipe) => { r.recipe = recipe; return true; };

    const opakRefresh = 'A1b2C3d4'.repeat(6);                 // 48 karakter, JWT değil
    await r._observe({
        status: () => 200,
        headers: () => ({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify({ value: { token: jwt(3600), refreshToken: 'Y'.repeat(40) } }),
        request: () => ({
            url: () => 'https://x/api/passoweb/SessionRenew',
            method: () => 'POST',
            postData: () => JSON.stringify({ rt: opakRefresh }),
            headers: () => ({}),
        }),
    });

    assert.ok(r.hasRecipe(), 'ilk yüklemedeki sessiz yenileme kaçırılmamalı');
    assert.ok(!r.recipe.bodyTemplate.includes(opakRefresh), 'ham kimlik bilgisi tarifte kalmamalı');
    assert.ok(r.recipe.bodyTemplate.includes(PLACEHOLDERS.refresh));
    assert.strictEqual(TokenRefresher.isMasked(r.recipe), true, 'tarif diske yazılabilir olmalı');
});

test('gözlem: defter gürültüye değil passo çağrılarına ayrılır', async () => {
    const r = new TokenRefresher();
    r.recipe = null;              // diskteki gerçek tarif testi kirletmesin
    const istek = (url, method) => ({
        status: () => 200,
        headers: () => ({ 'content-type': 'application/json' }),
        text: async () => '{}',
        request: () => ({ url: () => url, method: () => method, postData: () => '', headers: () => ({}) }),
    });

    await r._observe(istek('https://pagead2.googlesyndication.com/ccm/collect?en=page_view', 'POST'));
    await r._observe(istek('https://www.google-analytics.com/g/collect?v=2', 'POST'));
    await r._observe(istek('https://www.passo.com.tr/cdn-cgi/rum?', 'POST'));
    await r._observe(istek('https://ticketingweb.passo.com.tr/api/passoweb/getmenus/118', 'OPTIONS'));
    await r._observe(istek('https://www.passo.com.tr/chunk-PRKLN2TB.js', 'GET'));
    await r._observe(istek('https://www.passo.com.tr/assets/i18n/locales.json', 'GET'));
    await r._observe(istek('https://www.passo.com.tr/styles-UCB2SO6J.css', 'GET'));
    await r._observe(istek('https://ticketingweb.passo.com.tr/api/passoweb/getcontact', 'GET'));

    assert.strictEqual(r.seen.length, 1, 'sadece gerçek API çağrısı deftere girmeli');
    assert.ok(/getcontact/.test(r.seen[0].url), `beklenmeyen kayıt: ${r.seen[0].url}`);
    assert.strictEqual(r.seen[0].method, 'GET', 'passo API GET çağrıları da kaydedilmeli');
});

test('gözlem: defter son kayıtları tutar, ilkleri değil', async () => {
    const r = new TokenRefresher();
    r.recipe = null;
    const istek = (url) => ({
        status: () => 200,
        headers: () => ({ 'content-type': 'application/json' }),
        text: async () => '{}',
        request: () => ({ url: () => url, method: () => 'POST', postData: () => '', headers: () => ({}) }),
    });

    // Sayfa açılışı defteri doldurup asıl ilgilendiğimiz çağrıları dışarıda
    // bırakıyordu; pencere kaymalı olmalı.
    for (let i = 0; i < 80; i++) {
        await r._observe(istek(`https://ticketingweb.passo.com.tr/api/passoweb/cagri${i}`));
    }

    assert.ok(r.seen.length <= 60, `defter sınırı aşıldı: ${r.seen.length}`);
    assert.ok(/cagri79$/.test(r.seen[r.seen.length - 1].url), 'en son çağrı defterde olmalı');
    assert.ok(!r.seen.some(k => /cagri0$/.test(k.url)), 'en eski çağrı düşmüş olmalı');
});

test('gözlem: reklam ve analitik trafiği deftere girmez', async () => {
    const r = new TokenRefresher();
    r.recipe = null;
    const istek = (url) => ({
        status: () => 200,
        headers: () => ({ 'content-type': 'application/json' }),
        text: async () => '{}',
        request: () => ({ url: () => url, method: () => 'POST', postData: () => '', headers: () => ({}) }),
    });

    for (const u of [
        'https://www.google.com/rmkt/collect/727883865/?random=1',
        'https://analytics.google.com/g/collect?v=2',
        'https://analytics.tiktok.com/api/v2/pixel',
        'https://analytics-ipv6.tiktokw.us/ipv6/enrich_ipv6',
        'https://mc.yango.com/watch/110881275',
        'https://ams.creativecdn.com/tags/v2?type=json',
        'https://www.passo.com.tr/cdn-cgi/rum?',
    ]) {
        await r._observe(istek(u));
    }

    assert.strictEqual(r.seen.length, 0, 'gürültü defteri boğuyordu');
});

test('gözlem: teşhis defteri auth benzeri istekleri kaydeder', async () => {
    const r = new TokenRefresher();
    r.recipe = null;              // diskteki gerçek tarif testi kirletmesin
    const istek = (url, method, status) => ({
        status: () => status,
        headers: () => ({ 'content-type': 'application/json' }),
        text: async () => '{}',
        request: () => ({ url: () => url, method: () => method, postData: () => '', headers: () => ({}) }),
    });

    await r._observe(istek('https://x/api/passoweb/RefreshToken', 'POST', 401));
    await r._observe(istek('https://x/api/passoweb/getcategories?eventId=1', 'GET', 200));  // hot path
    await r._observe(istek('https://x/assets/logo.json', 'GET', 200));                      // ilgisiz GET

    assert.strictEqual(r.seen.length, 1, 'sadece auth benzeri istek deftere girmeli');
    assert.strictEqual(r.seen[0].status, 401, '401 de kaydedilmeli — asıl ipucu o');
});

test('rotasyon: eşzamanlı iki yenileme tek isteğe indirgenir', async () => {
    const r = new TokenRefresher();
    r.recipe = null;              // diskteki gerçek tarif testi kirletmesin
    r.recipe = {
        url: 'https://ticketingweb.passo.com.tr/api/passoweb/refreshtoken',
        method: 'POST',
        bodyTemplate: `{"refreshToken":"${PLACEHOLDERS.refresh}"}`,
        headers: {},
    };

    let cagri = 0;
    r.page = {
        isClosed: () => false,
        url: () => 'https://www.passo.com.tr/tr',
        goto: async () => {},
        evaluate: async (fn) => {
            // remember() ve _persist() de evaluate kullanıyor; sadece ağ
            // çağrısını sayalım — o, dört argümanla çağrılan tek yer.
            if (fn.length === 4) {
                cagri++;
                return { status: 200, data: { value: { token: 'T'.repeat(184), refreshToken: 'YENI-'.repeat(8), expireTokenDate: Date.now() + 600000 } } };
            }
            return { token: null, refresh: 'ESKI-'.repeat(8), expire: null };
        },
    };

    const [a, b] = await Promise.all([r.refresh(), r.refresh()]);

    assert.strictEqual(cagri, 1, 'rotasyonlu refresh token iki kez harcanmamalı');
    assert.strictEqual(a.ok, true);
    assert.strictEqual(b, a, 'ikinci çağrı süren isteği paylaşmalı');
});

test('opak belge: SecurityError sonrası siteye dönüp yeniden okur', async () => {
    const r = new TokenRefresher();
    r.recipe = null;              // diskteki gerçek tarif testi kirletmesin
    const page = fakePage({
        failTimes: 1,
        error: "SecurityError: Failed to read the 'localStorage' property from 'Window': Access is denied for this document.",
    });
    r.page = page;

    const known = await r.remember();
    assert.strictEqual(page.gotoCount, 1, 'siteye geri dönülmeliydi');
    assert.strictEqual(known.token, 't', 'onarımdan sonra token okunmalı');
    assert.strictEqual(r.healCount, 1);
    assert.strictEqual(r.lastError, null);
});

test('opak belge: alakasız hatada boşuna gezinme yapılmaz', async () => {
    const r = new TokenRefresher();
    r.recipe = null;              // diskteki gerçek tarif testi kirletmesin
    const page = fakePage({ failTimes: 1, error: 'Target closed' });
    r.page = page;

    await r.remember();
    assert.strictEqual(page.gotoCount, 0, 'her hatada sayfayı yeniden yüklemek yanlış');
    assert.ok(/Target closed/.test(r.lastError));
    assert.ok(/about:blank/.test(r.lastError), 'teşhis için sayfa adresi hataya eklenmeli');
});

test('opak belge: onarım da başarısızsa sessizce başarılı sayılmaz', async () => {
    const r = new TokenRefresher();
    r.recipe = null;              // diskteki gerçek tarif testi kirletmesin
    const page = fakePage({ failTimes: 2, error: 'SecurityError: Access is denied' });
    r.page = page;

    const known = await r.remember();
    assert.strictEqual(known.token, null);
    assert.ok(/onarim sonrasi da okunamadi/.test(r.lastError), `beklenmeyen hata: ${r.lastError}`);
});

const TokenGuard = require('../src/console/TokenGuard');
const runtimeConfig = require('../src/config');

// Ağsız TokenGuard: gerçek tarayıcı/oturum olmadan karar mantığını sınar.
function guardWith({ tokenLifeSec = 3600, refresh = null, recipe = null } = {}) {
    const g = new TokenGuard({ session: { browser: null, api: null } });
    g.refresher.recipe = recipe;
    g.refresher.known = { token: null, refresh, expire: null };
    runtimeConfig.AUTH_TOKEN = jwt(tokenLifeSec);
    return g;
}

test('ömür: storage_expire_token_date her formatta çözülür', () => {
    const hedef = Math.floor(Date.now() / 1000) + 1800;
    const yakin = (m) => Math.abs(m.unix() - hedef) < 90;

    assert.ok(yakin(TimeUtils.parseExpiry(String(hedef))), 'epoch saniye');
    assert.ok(yakin(TimeUtils.parseExpiry(String(hedef * 1000))), 'epoch milisaniye');
    assert.ok(yakin(TimeUtils.parseExpiry(new Date(hedef * 1000).toISOString())), 'ISO 8601');
    assert.ok(yakin(TimeUtils.parseExpiry(`"${new Date(hedef * 1000).toISOString()}"`)), 'tırnaklı ISO');

    const m = TimeUtils.parseExpiry('03.09.2026 14:30:00');
    assert.ok(m && m.isValid(), 'gg.aa.yyyy');
    assert.strictEqual(m.format('DD.MM.YYYY HH:mm'), '03.09.2026 14:30');

    for (const bos of [null, undefined, '', '   ', 'saçmalık']) {
        assert.strictEqual(TimeUtils.parseExpiry(bos), null, `çözülmemeliydi: ${bos}`);
    }
});

test('ömür: JWT olmayan tokende storage tarihine düşülür', () => {
    const g = guardWith({ refresh: 'r'.repeat(40) });
    runtimeConfig.AUTH_TOKEN = 'opak-passo-tokeni';        // JWT değil
    g.refresher.known.expire = new Date(Date.now() + 1800 * 1000).toISOString();

    assert.strictEqual(g.expirySource(), 'storage');
    const left = g.secondsLeft();
    assert.ok(left > 1700 && left <= 1800, `beklenmeyen ömür: ${left}`);
});

test('ömür: storage tarihi de yoksa dürüstçe null döner', () => {
    const g = guardWith({});
    runtimeConfig.AUTH_TOKEN = 'opak-passo-tokeni';
    g.refresher.known.expire = null;

    assert.strictEqual(g.expirySource(), null);
    assert.strictEqual(g.secondsLeft(), null);
    assert.strictEqual(g.expiresAt(), null);
});

test('ömür: storage tarihi öğrenme penceresini gerçekten açar', async () => {
    const g = guardWith({ refresh: 'r'.repeat(40) });
    runtimeConfig.AUTH_TOKEN = 'opak-passo-tokeni';

    // Ömrün son 2 dakikası: SPA kışkırtılmalı (eskiden null ömür yüzünden atlanıyordu)
    g.refresher.known.expire = new Date(Date.now() + 120 * 1000).toISOString();
    g.provoke = async () => { g._provoked = true; };
    const r = await g.learnIfNeeded({ budgetSec: 3600 });
    assert.strictEqual(r.attempted, true, 'ömür bilindiğine göre deneme yapılmalıydı');
    assert.strictEqual(g._provoked, true, 'giriş korumalı sayfaya gidilmeliydi');
});

test('pusu: 8 dakikalık token her nabızda gezinmeye yol açmaz', async () => {
    const g = guardWith({ refresh: 'r'.repeat(40) });
    runtimeConfig.AUTH_TOKEN = 'opak-passo-tokeni';
    g.refresher.known.expire = new Date(Date.now() + 120 * 1000).toISOString();

    let gezinme = 0;
    g.provoke = async () => { gezinme++; };

    await g.learnIfNeeded({ budgetSec: 3600 });          // ilk deneme geçmeli
    const ikinci = await g.learnIfNeeded({ budgetSec: 3600 });   // hemen ardından: bekleme

    assert.strictEqual(gezinme, 1, 'kısa ömürlü token her nabızda sayfa gezdirmemeli');
    assert.strictEqual(ikinci.reason, 'öğrenme bekleme süresinde');
});

test('pusu: refresh token yoksa durum dürüstçe bildirilir', () => {
    assert.deepStrictEqual(
        guardWith({ refresh: null }).refreshTokenInfo(),
        { present: false, opaque: false, expiresAt: null, secondsLeft: null }
    );
});

test('pusu: opak refresh tokenin ömrü bilinmiyor olarak işaretlenir', () => {
    const info = guardWith({ refresh: 'x'.repeat(64) }).refreshTokenInfo();
    assert.strictEqual(info.present, true);
    assert.strictEqual(info.opaque, true);
    assert.strictEqual(info.secondsLeft, null);
});

test('pusu: JWT refresh tokenin ömrü okunur', () => {
    const info = guardWith({ refresh: jwt(86400) }).refreshTokenInfo();
    assert.strictEqual(info.opaque, false);
    assert.ok(info.secondsLeft > 86300, `beklenmeyen ömür: ${info.secondsLeft}`);
});

test('pusu: token tazeyken öğrenme için sayfa yenilenmez', async () => {
    const g = guardWith({ tokenLifeSec: 7200 });
    const r = await g.learnIfNeeded({ budgetSec: 3600 });
    assert.strictEqual(r.attempted, false, 'taze token için reload boşuna');
    assert.strictEqual(r.reason, 'token henüz taze');
});

test('pusu: bütçe yokken öğrenme için sayfa yenilenmez', async () => {
    const g = guardWith({ tokenLifeSec: 60 });   // ölmek üzere ama vakit yok
    const r = await g.learnIfNeeded({ budgetSec: 10 });
    assert.strictEqual(r.attempted, false, 'T-10sn\'de reload hızı öldürür');
    assert.strictEqual(r.reason, 'bütçe yok');
});

test('pusu: tarif zaten varsa öğrenme denenmez', async () => {
    const g = guardWith({ tokenLifeSec: 60, refresh: 'r'.repeat(40), recipe: { url: 'https://x/refresh' } });
    g.refresher.page = { isClosed: () => false };
    const r = await g.learnIfNeeded({ budgetSec: 3600 });
    assert.deepStrictEqual(r, { attempted: false, learned: true });
});


const SeatFinder = require('../src/core/SeatFinder');

// keşif çıktısından birebir alınmış gerçek şekiller (derbi, event 12737319)
const KROKI = { value: { blockList: [
    { id: 87369, blockName: 'MARATON ALT ADİDAS D BLOK', seatViewList: [
        { isSold: true,  seatClassType: 101, id: 491396884, displayName: '1',  rowName: '1',
          rowNo: 1, refSeatClassId: 117, blockId: 87369, refSeatCategoryId: 0, seatId: 101 },
        { isSold: false, seatClassType: 101, id: 491397301, displayName: '22', rowName: '19',
          rowNo: 19, refSeatClassId: 14635, blockId: 87369, refChannelGroupId: 42658,
          rgb: '#6f00ff', refSeatCategoryId: 14370432, seatId: 19022 },
        { isSold: false, seatClassType: 101, id: 491397302, displayName: '23', rowName: '19',
          rowNo: 19, refSeatClassId: 14635, blockId: 87369, refChannelGroupId: 42658,
          rgb: '#6f00ff', refSeatCategoryId: 14370432, seatId: 19023 },
    ]},
    // blockId'si 0 gelen blok: id ebeveynden taşınmalı
    { id: 87399, blockName: 'KUZEY F BLOK.', seatViewList: [
        { isSold: false, id: 491386114, displayName: '24', rowName: '24', rowNo: 1,
          refSeatClassId: 1134, blockId: 0, refSeatCategoryId: 0, seatId: 107 },
    ]},
]}};

test('kroki: bloklar düzleştirilir, blok id ebeveynden taşınır', () => {
    const hepsi = SeatFinder.flattenBlocks(KROKI);
    assert.strictEqual(hepsi.length, 4);
    const kuzey = hepsi.find(s => s.id === 491386114);
    assert.strictEqual(kuzey.blockId, 87399, 'koltuğun blockId=0 ise blok id ebeveynden gelmeli');
    assert.strictEqual(kuzey.blockName, 'KUZEY F BLOK.');
});

test('kroki: kategorisiz koltuk satılabilir sayılmaz', () => {
    const satilabilir = SeatFinder.sellableSeats(SeatFinder.flattenBlocks(KROKI));

    // Dolu olan elenir; isSold:false ama refSeatCategoryId:0 olan da elenir —
    // o koltuk bu satışa kapalı (kombine/protokol).
    assert.strictEqual(satilabilir.length, 2, 'sadece kategorisi olan boş koltuklar');
    assert.ok(satilabilir.every(s => s.refSeatCategoryId === 14370432));
    assert.ok(!satilabilir.some(s => s.id === 491386114), 'kategorisiz koltuk satılabilir değil');
});

test('kroki: sepet gövdesi doğru alanlara eşlenir', () => {
    const [koltuk] = SeatFinder.sellableSeats(SeatFinder.flattenBlocks(KROKI));
    const p = SeatFinder.toBasketParams(koltuk, { eventId: 12737319, seatCategoryVariantId: 9947611 });

    assert.deepStrictEqual(p, {
        seatId: 491397301,
        seatClassId: 14635,            // refSeatClassId
        blockId: 87369,
        seatCategoryId: 14370432,      // refSeatCategoryId
        channelGroupId: 42658,         // ETKİNLİĞE göre değişir, sabit değil
        seatCategoryVariantId: 9947611,
        eventId: 12737319,
    });
});

test('kroki: çok bilette yan yana koltuk tercih edilir', () => {
    const satilabilir = SeatFinder.sellableSeats(SeatFinder.flattenBlocks(KROKI));
    const secim = SeatFinder.pickSeats(satilabilir, 2);

    assert.strictEqual(secim.length, 2);
    assert.strictEqual(secim[0].rowName, secim[1].rowName, 'aynı sırada olmalı');
    assert.strictEqual(secim[1].seatId - secim[0].seatId, 1, 'ardışık koltuk');
});

test('kroki: boş yanıt patlamaz', () => {
    assert.deepStrictEqual(SeatFinder.flattenBlocks(null), []);
    assert.deepStrictEqual(SeatFinder.flattenBlocks({ value: {} }), []);
    assert.deepStrictEqual(SeatFinder.sellableSeats([]), []);
    assert.deepStrictEqual(SeatFinder.pickSeats([], 2), []);
});

(async () => {
    for (const t of pending) await t();
    process.stdout.write(`\n${passed}/${pending.length} test geçti.\n`);
})();
