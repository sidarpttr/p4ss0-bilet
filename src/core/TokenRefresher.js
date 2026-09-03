const fs = require('fs');
const path = require('path');
const config = require('../config');
const CryptoUtils = require('../utils/CryptoUtils');
const JwtUtils = require('../utils/JwtUtils');
const TimeUtils = require('../utils/TimeUtils');

const RECIPE_FILE = path.join(__dirname, '../../data', 'refresh_recipe.json');

// Passo SPA'sinin localStorage anahtarlari.
const KEY_TOKEN   = 'storage_token';
const KEY_REFRESH = 'storage_refresh_token';
const KEY_EXPIRE  = 'storage_expire_token_date';

// Bir degerin TAMAMI JWT mi? Sekil kontrolu tek basina yetmez (versiyon
// numaralari da nokta iceriyor) — payload gercekten JSON'a cozulmeli.
const JWT_SHAPE = /^[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]*$/;
const looksLikeJwt = (v) => JWT_SHAPE.test(v) && !!JwtUtils.decodePayload(v);

// Bir metin bloguNUN ICINDE gomulu token/sir arar (maskeleme denetimi icin).
const EMBEDDED_JWT_RE = /[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{2,}/;
const LONG_SECRET_RE  = /[A-Za-z0-9_-]{60,}/;

const PH_REFRESH = '{{refreshToken}}';
const PH_ACCESS  = '{{accessToken}}';

// Botun kendi doverek cagirdigi veri endpointleri — asla token dondurmezler.
const HOT_PATH_RE = /allevents|getcategories|getvariants|getavailableblocklist|addbestseatstobasket|getuserinfo/i;

const SITE_URL = 'https://www.passo.com.tr';

// Giris korumali sayfa. Ana sayfa hicbir kimlikli istek atmiyor, dolayisiyla
// token olmus olsa bile SPA'nin yenileme yapmasi icin sebep olusmuyor.
// "Biletlerim" acilirken kullanicinin biletlerini cekmek zorunda — 401 alir,
// interceptor devreye girer, refresh cagrisi dogar.
const GATED_URL = `${SITE_URL}/tr/hesabim/biletlerim`;

// Icerigi veri OLMAYAN yanitlar. Refresh cagrisi text/plain donebiliyor
// (Angular preflight'tan kacinmak icin sik kullaniyor), o yuzden
// "sadece application/json" filtresi cagriyi kaciriyordu.
const NON_DATA_CT_RE = /html|image|css|javascript|font|video|audio|octet-stream/i;

// Teshis kaydinda tutulacak en fazla istek sayisi.
const SEEN_LIMIT = 60;

// Analitik/telemetri gurultusu. Defteri bunlar dolduruyordu; Passo'nun kendi
// cagrilari 25 kayitlik siniri gormeden tasiyordu.
const NOISE_RE = new RegExp([
    // reklam / analitik saglayicilari
    'googlesyndication', 'google-analytics', 'analytics\\.google', 'googletagmanager',
    'google\\.com/(rmkt|ccm|pagead)', 'doubleclick', 'facebook', 'connect\\.facebook',
    'tiktok', 'tiktokw', 'yango', 'yandex', 'creativecdn', 'criteo', 'insider',
    'hotjar', 'clarity\\.ms', 'sentry', 'bing\\.com', 'linkedin',
    // cloudflare telemetrisi
    'cdn-cgi/(rum|challenge|speculation)',
].join('|'), 'i');

// Statik varliklar. passo.com.tr'nin tamamini kaydetmek defteri chunk-*.js
// dosyalariyla dolduruyor ve asil API cagrilari sinira takilip disarida kaliyor.
const ASSET_RE = /\.(js|mjs|css|png|jpe?g|gif|svg|webp|ico|ttf|woff2?|eot|mp4|webm|map|json)(\?|$)/i;

// Passo'nun API ucnoktalari — teshiste HEPSI kaydedilsin (GET dahil):
// yenileme cagrisinin adini bilmiyoruz, metodunu da.
const PASSO_API_RE = /ticketingweb\.passo\.com\.tr|\/api\//i;

const AUTHISH_RE = /token|auth|refresh|login|renew|signin|oturum/i;

// Kullanici adi/sifre tasiyan govde: BUNU asla tarif olarak kaydetme.
// Login yaniti da yeni token dondurdugu icin refresh cagrisina benziyor;
// ayirt edemezsek kullanicinin sifresini diske yazma riski dogar.
const CREDENTIAL_BODY_RE = /"(password|pass|sifre|şifre|username|email|eposta|e-?posta|phone|telefon)"\s*:/i;

// Govde icinde gecen "uzun kimlik bilgisi" adayi (opak refresh token dahil).
const CREDENTIAL_VALUE_RE = /[A-Za-z0-9_\-+/=.]{32,}/g;

// "Belge opak" imzasi: about:blank, chrome-error sayfalari ve sandbox'lanmis
// belgeler localStorage'i bu hatayla reddediyor.
const OPAQUE_DOC_RE = /SecurityError|Access is denied|sandboxed|opaque origin/i;

// Tarayicinin kendi yonettigi headerlar — replay ederken gondermek hem
// gereksiz hem de fetch() tarafindan reddediliyor.
const DROP_HEADERS = new Set([
    'host', 'content-length', 'connection', 'cookie', 'origin', 'referer',
    'user-agent', 'accept-encoding', 'sec-fetch-mode', 'sec-fetch-site',
    'sec-fetch-dest', 'sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform',
]);

/**
 * Bir JSON agacindaki tum yapraklari (yol, deger) olarak dolasir.
 * Sayilar da lazim: Passo son kullanma tarihini epoch milisaniye SAYI olarak
 * donduruyor, sadece stringlere bakmak onu gorunmez kiliyordu.
 */
function* walk(node, trail = []) {
    if (typeof node === 'string' || typeof node === 'number') { yield [trail, node]; return; }
    if (!node || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node)) yield* walk(v, [...trail, k]);
}

// Alan adi kaliplari. Passo'nun access tokeni JWT DEGIL — 184 karakterlik opak
// bir base64 dizisi. Sadece JWT sekli aramak, yenileme yanitini gorsek bile
// "token yok" saymamiza yol aciyordu.
const TOKEN_KEY_RE   = /(^|_|\b)(access[_-]?)?token$|accesstoken|jwt|bearer/i;
const REFRESH_KEY_RE = /refresh/i;
const EXPIRE_KEY_RE  = /expire|expiry|expiration/i;

// Opak token icin en az uzunluk: kisa "token" alanlari (orn. csrf, "0") yanlis
// pozitif uretmesin.
const MIN_OPAQUE_TOKEN_LEN = 32;

// Makul son kullanma penceresi: bunun disindaki degerler damga degil, cop.
const EXPIRE_MIN_MS = 24 * 3600 * 1000;        // simdiden 1 gun geriye kadar
const EXPIRE_MAX_MS = 30 * 24 * 3600 * 1000;   // 30 gun ileriye kadar

/**
 * Yanittaki son kullanma alanini MUTLAK epoch milisaniyeye cevirir.
 *
 * Passo yenileme yanitinda bunu SURE olarak donduruyor ("19"), localStorage'da
 * ise MUTLAK damga tutuyor (1788388868789). Ikisini ayirt etmeden yazmak
 * SPA'nin durumunu bozuyor ve omur okunamaz hale geliyordu.
 *
 * @returns {number|null} epoch ms, ya da anlamlandirilamazsa null
 */
function normalizeExpire(value) {
    if (value === null || value === undefined || value === '') return null;

    let ms = null;
    const n = Number(value);

    if (Number.isFinite(n) && String(value).trim() !== '') {
        if (n > 1e12)          ms = n;                        // epoch milisaniye
        else if (n > 1e9)      ms = n * 1000;                 // epoch saniye
        else if (n > 0 && n <= 1000)  ms = Date.now() + n * 60000;   // dakika cinsinden sure
        else if (n > 1000)     ms = Date.now() + n * 1000;    // saniye cinsinden sure
    } else {
        const m = TimeUtils.parseExpiry(value);
        ms = m ? m.valueOf() : null;
    }

    if (ms === null) return null;

    // Sanity: gecmise gomulu ya da yillar sonrasina dusen degeri yazma.
    const now = Date.now();
    if (ms < now - EXPIRE_MIN_MS || ms > now + EXPIRE_MAX_MS) return null;
    return ms;
}

// Passo yenilemeyi hiz sinirina tabi tutuyor (~5 dakikada bir):
//   {"message":"Refresh token limitine ulasildi. 03.09.2026 02:12:22 kadar
//     beklemelisiniz.","resultCode":20394}
// Sinira tosladiktan sonra korlemesine tekrar denemek hem bosuna hem de
// pusunun en kritik aninda elimizi bagli birakabilir.
const RATE_LIMIT_RE = /limitine ula|rate.?limit|20394/i;
const RATE_LIMIT_DATE_RE = /(\d{2}\.\d{2}\.\d{4}[ T]\d{2}:\d{2}:\d{2})/;
const RATE_LIMIT_FALLBACK_SEC = 300;

/**
 * Yanit hiz siniri mi? Oyleyse ne zaman tekrar denenebilecegini soyler.
 * @returns {Object|null} moment ya da null
 */
function parseRateLimit(data) {
    const text = typeof data === 'string' ? data : JSON.stringify(data || '');
    if (!RATE_LIMIT_RE.test(text)) return null;

    const m = text.match(RATE_LIMIT_DATE_RE);
    if (m) {
        const d = TimeUtils.parseDate(m[1].replace('T', ' '));
        if (d && d.isValid()) return d;
    }
    // Tarihi okuyamadiysak bile sinira tosladigimizi biliyoruz.
    return TimeUtils.now().add(RATE_LIMIT_FALLBACK_SEC, 'seconds');
}

/**
 * Yanit govdesinden yeni oturum bilgilerini cikarir.
 * Alan adlarina degil, degerlerin SEKLINE bakiyor: Passo alan adini
 * degistirse bile (value.token → data.accessToken) calismaya devam eder.
 */
function extractSession(body) {
    if (!body || typeof body !== 'object') return {};

    let token = null, tokenExp = null, refresh = null, expire = null;

    const dahaIyiToken = (aday, adayExp) => {
        if (!token) return true;
        // JWT'ler arasinda en uzun omurlu kazanir; opaklar arasinda en uzun dizi.
        if (adayExp && tokenExp) return adayExp.isAfter(tokenExp);
        if (adayExp && !tokenExp) return true;
        if (!adayExp && tokenExp) return false;
        return aday.length > token.length;
    };

    for (const [trail, value] of walk(body)) {
        const key = String(trail[trail.length - 1] || '').toLowerCase();

        // Süre mi mutlak damga mı — ayırt etmeden yazmak SPA'yı bozuyordu.
        if (EXPIRE_KEY_RE.test(key)) { expire = normalizeExpire(value) ?? expire; continue; }

        if (typeof value !== 'string') continue;

        if (REFRESH_KEY_RE.test(key)) {
            if (value.length > 16) refresh = value;
            continue;
        }

        // Ya alan adi tokeni isaret ediyor ya da deger JWT'nin ta kendisi.
        const adAday = TOKEN_KEY_RE.test(key) && value.length >= MIN_OPAQUE_TOKEN_LEN;
        if (!adAday && !looksLikeJwt(value)) continue;

        const exp = JwtUtils.expiresAt(value);
        if (dahaIyiToken(value, exp)) { token = value; tokenExp = exp; }
    }

    return { token, refresh, expire };
}

/**
 * Passo oturumunu KENDI BASINA tazeler.
 *
 * TokenGuard yalnizca localStorage'i okur — yani SPA'nin tokeni yenilemesini
 * bekler. Ama botun istekleri ham fetch() ile gidiyor, SPA'nin interceptor'ina
 * ugramiyor; dolayisiyla SPA hicbir zaman yenileme tetiklemiyor ve access token
 * satis anina kadar yaslanip oluyor.
 *
 * Buradaki cozum iki adimli:
 *   1. ogren  — SPA bir kez refresh cagrisi yaptiginda istegi yakalayip
 *               "tarif" olarak diske yazar (URL, govde sablonu, headerlar).
 *   2. uygula — refresh tokenle o cagriyi kendimiz tekrar oynatiriz (~200ms),
 *               sayfa yenilemeden, T-5sn'de bile guvenle.
 */
class TokenRefresher {
    constructor({ onToken = null } = {}) {
        this.recipe = TokenRefresher.loadRecipe();
        this.onToken = onToken;          // (token, kaynak) => void
        this.known = { token: null, refresh: null, expire: null };
        this.page = null;
        this.lastError = null;
        this.refreshCount = 0;
        this.healCount = 0;
        this.seen = [];                  // teshis: gozlemlenen auth'a benzer istekler
        this._inFlight = null;           // suren yenileme (rotasyon yarisini onler)
        this.lastFailure = null;         // son basarisiz yenilemenin sunucu yaniti
        this.refreshHistory = [];        // rotasyon takibi (deger degil, parmak izi)
        this._lastRefreshSeen = null;
        this.renewNotBefore = null;      // hiz siniri penceresi
        this.rateLimitCount = 0;
        this.capturedAt = this.recipe?.capturedAt || null;
    }

    static loadRecipe() {
        try {
            if (fs.existsSync(RECIPE_FILE)) {
                return JSON.parse(fs.readFileSync(RECIPE_FILE, 'utf-8'));
            }
        } catch (e) { /* bozuk tarif = tarif yok */ }
        return null;
    }

    /**
     * Tarifte maskelenmemis bir sir kalmis mi?
     * Refresh token uzun omurlu bir kimlik bilgisi — diske yazarken yer
     * tutucuya cevrilmis olmasi sart, aksi halde tarif bellekte kalir.
     */
    static isMasked(recipe) {
        const blob = JSON.stringify({ b: recipe.bodyTemplate, h: recipe.headers });
        const stripped = blob.split(PH_REFRESH).join('').split(PH_ACCESS).join('');
        // Yer tutucular cikarildiktan sonra geriye uzun bir token kalmamali.
        return !EMBEDDED_JWT_RE.test(stripped) && !LONG_SECRET_RE.test(stripped);
    }

    saveRecipe(recipe) {
        this.recipe = recipe;
        this.capturedAt = recipe.capturedAt;

        if (!TokenRefresher.isMasked(recipe)) {
            // Bu oturumda kullanilabilir ama diske yazilmaz.
            this.lastError = 'tarif maskelenemedi, diske yazilmadi';
            return false;
        }

        try {
            fs.mkdirSync(path.dirname(RECIPE_FILE), { recursive: true });
            fs.writeFileSync(RECIPE_FILE, JSON.stringify(recipe, null, 2) + '\n', 'utf-8');
            return true;
        } catch (e) {
            this.lastError = e.message;
            return false;
        }
    }

    hasRecipe() { return !!(this.recipe && this.recipe.url); }

    /** Sayfanin su anki adresi (kapali/bozuksa null). */
    pageUrl() {
        try { return this.page ? this.page.url() : null; } catch (e) { return null; }
    }

    async _readStorage() {
        return this.page.evaluate((kt, kr, ke) => {
            const clean = (v) => v ? String(v).replace(/^"|"$/g, '').replace(/^Bearer\s+/i, '') : null;
            return {
                token:   clean(localStorage.getItem(kt)),
                refresh: clean(localStorage.getItem(kr)),
                expire:  clean(localStorage.getItem(ke)),
            };
        }, KEY_TOKEN, KEY_REFRESH, KEY_EXPIRE);
    }

    /**
     * Belge opak hale gelmisse siteye geri doner.
     *
     * about:blank ve basarisiz gezinme sonrasi kalan chrome-error sayfalarinda
     * localStorage "SecurityError: Access is denied" atiyor. Gece boyu suren
     * pusuda tek bir gecici ag hatasi sayfayi bu duruma dusurup token
     * makinesinin tamamini sessizce olduruyordu — kendimiz toparliyoruz.
     */
    async healDocument() {
        if (!this.page || this.page.isClosed()) return false;
        try {
            await this.page.goto(SITE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
            this.healCount++;
            return true;
        } catch (e) {
            this.lastError = `belge onarilamadi: ${e.message}`;
            return false;
        }
    }

    /**
     * Bir sirrin kimligi — degeri ifsa etmeden "ayni mi degisti mi" demek icin.
     * Rotasyonlu refresh tokende tek kritik soru bu.
     */
    static fingerprint(v) {
        if (!v) return '—';
        return `${v.slice(0, 4)}…${v.slice(-4)} (${v.length})`;
    }

    /** Refresh tokenin degistigi her ani kaydeder (rotasyon takibi). */
    _trackRefresh(value) {
        if (!value || value === this._lastRefreshSeen) return;
        this._lastRefreshSeen = value;
        this.refreshHistory.push({
            fp: TokenRefresher.fingerprint(value),
            at: new Date().toISOString().slice(11, 19),
        });
        if (this.refreshHistory.length > 12) this.refreshHistory.shift();
    }

    /** localStorage'daki oturum ucluisunu okur ve hatirlar. */
    async remember() {
        if (!this.page || this.page.isClosed()) return this.known;

        try {
            this.known = await this._readStorage();
            this._trackRefresh(this.known.refresh);
            this.lastError = null;
            return this.known;
        } catch (e) {
            if (!OPAQUE_DOC_RE.test(e.message)) {
                this.lastError = `${e.message} (sayfa: ${this.pageUrl()})`;
                return this.known;
            }
            // Belge storage veremiyor — siteye geri donup bir kez daha dene.
            this.lastError = `belge storage vermiyor (sayfa: ${this.pageUrl()}), onariliyor...`;
        }

        if (!await this.healDocument()) return this.known;

        try {
            this.known = await this._readStorage();
            this.lastError = null;
        } catch (e) {
            this.lastError = `onarim sonrasi da okunamadi: ${e.message} (sayfa: ${this.pageUrl()})`;
        }
        return this.known;
    }

    /**
     * Sayfaya baglanir: hem refresh cagrisini ogrenir hem de SPA'nin kendi
     * urettigi taze tokenleri aninda yakalar (120sn'lik nabzi beklemeden).
     */
    async attach(page) {
        this.page = page;

        // Dinleyici HER SEYDEN once baglanmali.
        // remember() opak belgede healDocument() -> goto tetikleyebiliyor; bu
        // gezinme sirasinda SPA acilip sessizce tokeni yeniliyor. Dinleyiciyi
        // remember()'dan SONRA baglamak, yakalamak istedigimiz tek cagriyi
        // tam da olustugu anda kaciriyordu.
        page.on('response', (res) => {
            this._observe(res).catch(() => { /* gozlem hic patlatmasin */ });
        });

        await this.remember();
    }

    async _observe(res) {
        const req = res.request();
        const url = req.url();

        // Satis aninda bu endpointlere saniyede onlarca istek gidiyor ve
        // hicbiri token tasimiyor — govdelerini ayristirmak bos maliyet.
        if (HOT_PATH_RE.test(url)) return;

        const postData = req.postData() || '';
        const ct = res.headers()['content-type'] || '';

        // Teshis defteri: ogrenme tutmazsa "bilinmiyor" demek yerine SPA'nin
        // gercekte ne cagirdigini gosterebilelim.
        let kayit = null;
        const logla = (ek = {}) => {
            if (kayit) { Object.assign(kayit, ek); return; }
            if (NOISE_RE.test(url)) return;              // analitik gürültüsü defteri boğuyordu
            if (req.method() === 'OPTIONS') return;      // preflight; asıl istek zaten arkasından geliyor
            if (ASSET_RE.test(url)) return;              // chunk-*.js, css, font: defteri dolduruyorlardı
            kayit = {
                url: url.slice(0, 160),
                method: req.method(),
                status: res.status(),
                ct: ct.split(';')[0],
                body: !!postData,
                // Govde sekli, yeni bir akisi ogrenmek icin sart: hangi alanlar,
                // id'ler nasil geciyor. Kimlik govdelerini asla saklamiyoruz.
                reqBody: !postData ? null
                    : (CREDENTIAL_BODY_RE.test(postData) ? '(kimlik gövdesi gizlendi)' : postData.slice(0, 400)),
                ...ek,
            };
            this.seen.push(kayit);

            // KAYAN pencere: ilk N degil SON N kayit onemli. Sinira gelince
            // yeni kayitlari reddetmek, sayfa acilisinin defteri doldurup asil
            // ilgilendigimiz (koltuk secimi gibi) cagrilari disarida birakmasi
            // demekti.
            if (this.seen.length > SEEN_LIMIT) this.seen.shift();
        };

        // Passo'nun API çağrılarını metoduna bakmadan kaydet: yenileme
        // ucnoktasinin adini da metodunu da bilmiyoruz, aramak icin hepsi lazim.
        if (PASSO_API_RE.test(url) || req.method() !== 'GET' || AUTHISH_RE.test(url)) logla();

        if (res.status() !== 200) return;
        if (NON_DATA_CT_RE.test(ct)) return;

        // JSON'u content-type'a GUVENEREK degil, deneyerek cozuyoruz: refresh
        // cagrisi text/plain donebiliyor ve eski filtre onu kaciriyordu.
        let body;
        try {
            const text = await res.text();
            if (!text || text.length > 2000000) return;

            // Yanit sekli de teshis icin lazim: koltuk id'si hangi alanda,
            // musaitlik nasil isaretleniyor gibi sorularin cevabi burada.
            if (kayit) kayit.resSample = text.slice(0, 400);

            body = JSON.parse(text);
        } catch (e) { return; }

        const found = extractSession(body);
        if (!found.token) return;

        // Token DONDUREN her yanit deftere girsin — GET olsa, URL'si masum
        // gorunse bile. Yakalayamadigimizda tek ipucumuz bu satir olacak.
        logla({ token: true, refreshInBody: !!found.refresh });

        // ── Taze token yakalandi: nabzi beklemeden devreye al ──
        if (this.onToken) this.onToken(found.token, url);

        // ── Bu cagri refresh cagrisi mi? ──
        // Login cagrisi da yeni token donduruyor; onu tarif sanirsak kullanicinin
        // sifresini diske yazariz. Govdede kimlik alani varsa kesinlikle atla.
        if (CREDENTIAL_BODY_RE.test(postData)) { logla({ atlandi: 'kimlik gövdesi (login)' }); return; }

        // Kesin ayirt edici: istek govdesi elimizdeki refresh tokeni tasiyor.
        const carriesRefresh = !!(this.known.refresh && postData.includes(this.known.refresh));

        // Ilk sayfa yuklemesinde localStorage'i henuz okuyamamis olabiliriz
        // (about:blank'te storage yok). O anda gerceklesen sessiz yenilemeyi
        // kacirmamak icin zayif ipuclarina da bakiyoruz: govde uzun bir kimlik
        // bilgisi tasiyor ve yanit yeni token donduruyor.
        const looksLikeRefresh = !!postData &&
            (AUTHISH_RE.test(url) || CREDENTIAL_VALUE_RE.test(postData));
        CREDENTIAL_VALUE_RE.lastIndex = 0;   // /g bayragi: durum sifirlanmali

        const score = carriesRefresh ? 2 : (looksLikeRefresh ? 1 : 0);
        if (score === 0) { logla({ atlandi: postData ? 'gövde ipucu yok' : 'gövdesiz istek' }); return; }
        if (this.hasRecipe() && (this.recipe.score || 0) > score) { logla({ atlandi: 'daha iyi tarif var' }); return; }

        const yazildi = this.saveRecipe(this._buildRecipe(req, url, postData, score, found));
        logla({ tarif: yazildi ? `kaydedildi (skor ${score})` : `bellekte (skor ${score}, diske yazılamadı)` });

        // Bundan sonraki istekler kesin eslesme (score 2) yakalayabilsin.
        if (found.refresh && !this.known.refresh) this.known.refresh = found.refresh;
    }

    /** Yakalanan istegi, token degerleri yer tutucuya cevrilmis tarife donusturur. */
    _buildRecipe(req, url, postData, score, found) {
        const mask = (s) => {
            if (!s) return s;
            let out = s;
            if (this.known.refresh) out = out.split(this.known.refresh).join(PH_REFRESH);
            if (this.known.token)   out = out.split(this.known.token).join(PH_ACCESS);

            // Refresh tokeni henuz bilmiyorduk (ilk yukleme): govdedeki uzun
            // kimlik bilgisi zaten O'dur. Yer tutucuya cevirmezsek hem tarif
            // diske yazilamaz hem de replay eski tokenle yapilir.
            if (!this.known.refresh) {
                const adaylar = out.match(CREDENTIAL_VALUE_RE) || [];
                const enUzun = adaylar.sort((a, b) => b.length - a.length)[0];
                if (enUzun) out = out.split(enUzun).join(PH_REFRESH);
            }
            return out;
        };

        const headers = {};
        let signed = false;
        for (const [k, v] of Object.entries(req.headers())) {
            const lk = k.toLowerCase();
            if (DROP_HEADERS.has(lk) || lk.startsWith(':')) continue;
            if (lk === 'cvr' || lk === 'utc') { signed = true; continue; } // her seferinde yeniden uretilecek
            headers[lk] = mask(v);
        }

        return {
            url,
            method: req.method(),
            bodyTemplate: mask(postData) || null,
            headers,
            signed,                       // cvr/utc imzasi gerekiyor mu
            score,
            // hangi alanlarin dondugu — teshis icin, calisma icin degil
            responseShape: { token: !!found.token, refresh: !!found.refresh, expire: !!found.expire },
            capturedAt: new Date().toISOString(),
        };
    }

    /** Tazeleyebilecek durumda miyiz? */
    canRefresh() {
        return this.hasRecipe() && !!this.known.refresh && !!this.page && !this.page.isClosed();
    }

    /**
     * Tarifi oynatir: yeni access token uretir, localStorage'a yazar, doner.
     * @returns {Promise<{ok:boolean, token?:string, status:number, error?:string}>}
     */
    /**
     * Passo her yenilemede YENI bir refresh token donduruyor (rotasyon), yani
     * eldeki kimlik tek kullanimlik. Iki yenileme ayni anda calisirsa ikincisi
     * yanmis bir tokenle gider ve oturumun tamamini goturur — pusuda beat() ile
     * 401 kurtarmasi ayni ana denk gelebilir. Ucu acik istek tek olmali.
     */
    async refresh() {
        if (this._inFlight) return this._inFlight;

        this._inFlight = this._refresh().finally(() => { this._inFlight = null; });
        return this._inFlight;
    }

    _hasAuthHeader(headers) {
        return Object.keys(headers || {}).some(k => k.toLowerCase() === 'authorization');
    }

    /** Tarifi sayfa baglaminda calistirir (cerezler ve TLS parmak izi gercek). */
    async _send(recipe, headers, body) {
        return this.page.evaluate(async (url, method, hdrs, payload) => {
            try {
                const opts = {
                    method,
                    credentials: 'include',
                    headers: { 'Accept': 'application/json, text/plain, */*', ...hdrs },
                };
                if (payload != null && method !== 'GET' && method !== 'HEAD') opts.body = payload;

                const r = await fetch(url, opts);
                const text = await r.text();
                let data = null;
                try { data = JSON.parse(text); } catch (e) { data = text; }
                return { status: r.status, data };
            } catch (e) {
                return { status: 0, error: e.toString() };
            }
        }, recipe.url, recipe.method, headers, body);
    }

    /** Hiz siniri yuzunden beklememiz gereken saniye (0 = serbest). */
    renewAvailableIn() {
        if (!this.renewNotBefore) return 0;
        return Math.max(0, this.renewNotBefore.diff(TimeUtils.now(), 'seconds'));
    }

    async _refresh() {
        // Sinirdayken istek atmak bosuna — bazi sunucular pencereyi de uzatir.
        const bekle = this.renewAvailableIn();
        if (bekle > 0) {
            return {
                ok: false, status: 0, rateLimited: true, notBefore: this.renewNotBefore,
                error: `hız sınırı: ${bekle} sn sonra (${this.renewNotBefore.format('HH:mm:ss')})`,
            };
        }

        await this.remember();
        if (!this.hasRecipe())    return { ok: false, status: 0, error: 'refresh tarifi yok (once ogrenilmeli)' };
        if (!this.known.refresh)  return { ok: false, status: 0, error: 'localStorage\'da refresh token yok' };

        const r = this.recipe;
        const fill = (s) => String(s)
            .split(PH_REFRESH).join(this.known.refresh)
            .split(PH_ACCESS).join(this.known.token || config.AUTH_TOKEN || '');

        const body = r.bodyTemplate ? fill(r.bodyTemplate) : null;

        const headers = {};
        for (const [k, v] of Object.entries(r.headers || {})) headers[k] = fill(v);

        if (r.signed) {
            const { cvr, utcValue } = CryptoUtils.generateCvrAndUtc(r.url, config.AUTH_TOKEN || this.known.token || '');
            headers.cvr = cvr;
            headers.utc = utcValue;
        }

        let res;
        try {
            res = await this._send(r, headers, body);
        } catch (e) {
            this.lastError = e.message;
            return { ok: false, status: 0, error: e.message };
        }

        if (res.error) {
            this.lastError = res.error;
            return { ok: false, status: 0, error: res.error };
        }

        let found = extractSession(res.data);

        // 401/403: tarifte Authorization yoktu ama uçnokta onu bekliyor olabilir.
        // Angular interceptor'ı bazı kurulumlarda refresh çağrısına da başlık
        // ekliyor ve yakalarken göremediğimiz bir şey olabiliyor. Bir kez daha
        // dene; tutarsa başlığı tarife kalıcı olarak yaz.
        // Hız sınırı da 401 dönüyor ama başlık eklemek onu çözmez — ikinci
        // istek sadece sınırı besler. Yeniden denemeden önce ayırt et.
        const zatenSinir = !found.token ? parseRateLimit(res.data) : null;

        if (!found.token && !zatenSinir && (res.status === 401 || res.status === 403) && !this._hasAuthHeader(headers)) {
            const token = this.known.token || config.AUTH_TOKEN;
            if (token) {
                const retryHeaders = { ...headers, authorization: `Bearer ${token}` };
                const retry = await this._send(r, retryHeaders, body).catch(() => null);
                const retryFound = retry && !retry.error ? extractSession(retry.data) : {};

                if (retryFound.token) {
                    this.recipe.headers = { ...(this.recipe.headers || {}), authorization: `Bearer ${PH_ACCESS}` };
                    this.saveRecipe(this.recipe);
                    res = retry;
                    found = retryFound;
                }
            }
        }

        if (!found.token) {
            // Sunucunun ne dediğini SAKLA. "yanıtta token yok" tek başına
            // teşhis edilemez; asıl bilgi gövdedeki hata mesajı.
            this.lastFailure = {
                status: res.status,
                body: (typeof res.data === 'string' ? res.data : JSON.stringify(res.data) || '').slice(0, 400),
                at: new Date().toISOString(),
            };

            // Hız sınırı bir arıza değil, bir zamanlama kuralı. Ne zaman
            // serbest kalacağımızı bilirsek boşuna deneyip elimizi bağlamayız.
            const limit = parseRateLimit(res.data);
            if (limit) {
                this.renewNotBefore = limit;
                this.rateLimitCount++;
                this.lastError = `hız sınırı: ${limit.format('HH:mm:ss')} sonrası`;
                return {
                    ok: false, status: res.status, rateLimited: true, notBefore: limit,
                    error: this.lastError, body: this.lastFailure.body,
                };
            }

            this.lastError = `yanitta token yok (HTTP ${res.status})`;
            return { ok: false, status: res.status, error: this.lastError, body: this.lastFailure.body };
        }

        this.lastFailure = null;
        this.renewNotBefore = null;

        await this._persist(found);
        this.refreshCount++;
        this.lastError = null;

        if (this.onToken) this.onToken(found.token, 'refresh');
        return { ok: true, token: found.token, status: res.status };
    }

    /**
     * Yeni oturumu localStorage'a yazar. Sayfadaki SPA ile botun ayni tokeni
     * kullanmasi sart: aksi halde SPA eski tokenle 401 alip oturumu dusuruyor.
     */
    async _persist({ token, refresh, expire }) {
        this.known.token = token;
        if (refresh) this.known.refresh = refresh;
        if (expire)  this.known.expire = expire;

        try {
            // expire artik daima mutlak epoch ms; Passo'nun localStorage'da
            // tuttugu bicimle ayni. Anlamlandiramadiysak HIC yazmiyoruz —
            // bozuk bir damga yazmak omru okunamaz hale getiriyor.
            await this.page.evaluate((kt, kr, ke, t, rt, ex) => {
                const put = (k, v) => {
                    if (v === null || v === undefined || v === '') return;

                    // Passo bazi degerleri JSON olarak (tirnakli) sakliyor —
                    // okurken tirnak soyuyoruz, yazarken de AYNI bicimde geri
                    // koymak zorundayiz. Ham string yazmak SPA'nin acilistaki
                    // JSON.parse'ini patlatiyor ve sonuc beyaz ekran oluyor.
                    const eski = localStorage.getItem(k);
                    const tirnakli = typeof eski === 'string' && eski.startsWith('"');
                    localStorage.setItem(k, tirnakli ? JSON.stringify(String(v)) : String(v));
                };
                put(kt, t); put(kr, rt); put(ke, ex);
            }, KEY_TOKEN, KEY_REFRESH, KEY_EXPIRE, token, refresh, expire);
        } catch (e) {
            // Yazamamak olumcul degil: token yine de config'e adopt edilecek.
            this.lastError = e.message;
        }
    }
}

module.exports = TokenRefresher;
module.exports.RECIPE_FILE = RECIPE_FILE;
module.exports.extractSession = extractSession;
module.exports.SITE_URL = SITE_URL;
module.exports.GATED_URL = GATED_URL;
module.exports.PLACEHOLDERS = { refresh: PH_REFRESH, access: PH_ACCESS };
