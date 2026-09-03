const config = require('../config');
const JwtUtils = require('../utils/JwtUtils');
const TimeUtils = require('../utils/TimeUtils');
const TokenRefresher = require('../core/TokenRefresher');

// Sayfa yenilemeyi göze almak için gereken en az süre (sn).
const RELOAD_MIN_BUDGET_SEC = 40;

// Token ömrü bunun altına inince kendimiz yenileriz.
//
// 600 idi ve bu bir hataydı: Passo'nun access tokeni ~8 dakika yaşıyor, yani
// token DOĞDUĞU AN eşiğin altında kalıyordu. Sonuç: her nabızda yenileme (ya da
// tarif yokken her nabızda sayfa gezinmesi) — 8 saatlik pusuda yüzlerce gereksiz
// gezinme ve cloudflare riski. 240sn, 120sn'lik nabza iki deneme hakkı bırakıyor.
const RENEW_THRESHOLD_SEC = 240;

// Öğrenme denemeleri arası en az bekleme. Tarif yokken her nabızda sayfa
// gezinmek pusuyu ele verir; bir token ömrü kadar ara vermek yeterli.
const LEARN_COOLDOWN_SEC = 600;

// Ömür HİÇ okunamıyorsa yenileme aralığı. Bilinmeyen ömrü "yenileme gerekmiyor"
// saymak, bu projedeki en pahalı hata sınıfı: sessizce hiçbir şey yapmamak.
// Ölçemiyorsak körlemesine ama düzenli yenileriz — maliyeti 200ms.
//
// 300 değil 420: Passo yenilemeyi ~5 dakikada bire sınırlıyor, tam sınırda
// dolaşmak her turda 401 yemek demek.
const RENEW_FALLBACK_SEC = 420;

/**
 * Oturum tokenini canlı tutar.
 *
 * Temel kural: token T-0'da tazelenmez, bekleme boyunca tazelenir.
 * - hotSwap()     ~10ms  → localStorage'dan oku, 401 anında bile kullanılabilir
 * - renew()       ~200ms → refresh token ile YENİ token üret (tarif öğrenilmişse)
 * - beat()        ~100ms → hotSwap + gerekiyorsa renew + GetUserInfo (keep-alive)
 * - hardRefresh() ~3-10s → sayfa reload, SADECE warm-up öncesi
 *
 * hotSwap pasiftir: SPA'nın tokeni yenilemesini umut eder. Ama botun istekleri
 * ham fetch() ile gittiği için SPA'nın interceptor'ı hiç çalışmaz — yani kimse
 * yenilemez. renew() bu boşluğu kapatır: tokeni biz üretiriz.
 */
class TokenGuard {
    constructor(session) {
        this.session = session;
        this.lastCheckedAt = null;
        this.lastStatus = 'unknown';   // 'ok' | 'dead' | 'unknown'
        this.swapCount = 0;
        this.renewCount = 0;
        this.lastReadError = null;
        this.lastRenewError = null;
        this.lastLearnAt = null;
        this.lastRenewAt = null;

        // SPA kendi tokenini yenilerse anında yakala (nabzı bekleme).
        this.refresher = new TokenRefresher({
            onToken: (token) => this.adopt(token),
        });
    }

    get browser() { return this.session.session.browser; }
    get api()     { return this.session.session.api; }
    get token()   { return config.AUTH_TOKEN; }

    /**
     * Tokenin son kullanma anı.
     *
     * Passo'nun access tokeni JWT değil: ömrü tokenin içinden okunamıyor, SPA
     * onu localStorage'a storage_expire_token_date olarak ayrı yazıyor. Önce
     * JWT'yi deniyoruz (başka kurulumlar için), olmazsa o damgaya düşüyoruz.
     * Bu olmadan tüm ömür mantığı (nabız, pusu raporu, öğrenme penceresi)
     * sessizce devre dışı kalıyordu.
     */
    expiresAt() {
        return JwtUtils.expiresAt(config.AUTH_TOKEN)
            || TimeUtils.parseExpiry(this.refresher.known.expire);
    }

    secondsLeft() {
        const exp = this.expiresAt();
        return exp ? exp.diff(TimeUtils.now(), 'seconds') : null;
    }

    /** Ömrün nereden okunduğu — teşhis için. */
    expirySource() {
        if (JwtUtils.expiresAt(config.AUTH_TOKEN)) return 'jwt';
        if (TimeUtils.parseExpiry(this.refresher.known.expire)) return 'storage';
        return null;
    }

    /**
     * Token hedef zamandan sonra da yaşıyor mu?
     * true / false / null (JWT değil, bilinmiyor)
     */
    survivesUntil(targetMoment, marginSec = 120) {
        const exp = this.expiresAt();
        if (!exp) return null;
        return exp.isAfter(targetMoment.clone().add(marginSec, 'seconds'));
    }

    /**
     * Tazeleyiciyi aktif sayfaya bağlar. "bağlan" ve her tarayıcı yeniden
     * başlatmasından sonra çağrılmalı — dinleyiciler sayfaya özel.
     */
    async attachRefresher(page) {
        if (!page) return false;
        await this.refresher.attach(page);
        return true;
    }

    /** Refresh tarifi öğrenilmiş mi? (öğrenilmemişse renew çalışamaz) */
    canRenew() { return this.refresher.canRefresh(); }

    /**
     * Şimdi yenilemeli miyiz?
     * Ömür biliniyorsa eşiğe göre; bilinmiyorsa zamana göre. Bilinmeyen ömrü
     * "gerek yok" saymak yenilemeyi sessizce kapatıyordu.
     */
    needsRenew() {
        // Passo yenilemeyi ~5 dakikada bire sınırlıyor. Sınırdayken denemek
        // hem boşuna hem de asıl ihtiyaç duyduğumuz anda pencereyi meşgul eder.
        if (this.renewAvailableIn() > 0) return false;

        const left = this.secondsLeft();
        if (left !== null) return left < RENEW_THRESHOLD_SEC;

        const since = this.lastRenewAt
            ? TimeUtils.now().diff(this.lastRenewAt, 'seconds')
            : Infinity;
        return since > RENEW_FALLBACK_SEC;
    }

    /** Hız sınırı nedeniyle beklenmesi gereken saniye (0 = serbest). */
    renewAvailableIn() { return this.refresher.renewAvailableIn(); }

    /**
     * Refresh token ile YENİ access token üretir (~200ms, sayfa yenilenmez).
     * hotSwap'ten farkı: bir token beklemez, üretir.
     */
    async renew() {
        const res = await this.refresher.refresh();
        if (res.ok) {
            this.lastRenewAt = TimeUtils.now();
            // Yeni token her zaman daha uzun ömürlü olmalı ama sunucu aynısını
            // döndürse bile devreye almak zararsız — force ile geçiyoruz.
            this.adopt(res.token, { force: true });
            this.renewCount++;
            this.lastRenewError = null;
        } else {
            this.lastRenewError = res.error || `HTTP ${res.status}`;
        }
        return res;
    }

    /**
     * Token hedefe kadar yaşamıyorsa şimdiden yeniler.
     * Bekleme boyunca çağrılır — T-0'da değil.
     */
    async ensureSurvives(targetMoment, marginSec = 120) {
        if (this.survivesUntil(targetMoment, marginSec) !== false) return { needed: false, ok: true };
        if (!this.canRenew()) return { needed: true, ok: false, error: this.refresher.lastError || 'tarif yok' };

        const res = await this.renew();
        return { needed: true, ok: res.ok, error: res.error };
    }

    /**
     * localStorage'dan token okur. Sayfa yenilemez — maliyeti milisaniye.
     */
    async readFromStorage() {
        const browser = this.browser;
        if (!browser || !browser.page) {
            this.lastReadError = 'tarayıcı yok';
            return null;
        }

        // Okuma tek yerden geçsin: TokenRefresher opak belgeyi (about:blank,
        // chrome-error) tespit edip siteye geri dönerek onarıyor. Burada ayrı
        // bir evaluate tutmak, hotSwap'i o onarımdan mahrum bırakıyordu.
        if (!this.refresher.page || this.refresher.page !== browser.page) {
            this.refresher.page = browser.page;
        }

        const known = await this.refresher.remember();

        // Tarayıcı çökmesi ile "localStorage boş" tamamen farklı sorunlar;
        // ikisini de sessizce null'a düşürmek teşhisi imkânsız kılıyordu.
        this.lastReadError = known.token ? null : this.refresher.lastError;
        return known.token;
    }

    /** Teşhis: sayfanın şu anki adresi (opak belge avında ilk bakılacak yer). */
    pageUrl() { return this.refresher.pageUrl(); }

    /** Tarayıcı hâlâ ayakta mı? */
    isBrowserAlive() {
        const browser = this.browser;
        return !!(browser && browser.page && !browser.page.isClosed());
    }

    /**
     * Arka plandaki (ekran dışına konumlanmış) pencereyi kullanıcının önüne getirir.
     *
     * Kritik: "başlat" çalışırken readline kapalı olduğu için kullanıcı konsola
     * komut YAZAMAZ. Token ölürse tek uygulanabilir kurtarma yolu, pencereyi
     * programatik olarak ekrana getirip kullanıcının orada giriş yapmasıdır.
     * Tarayıcıyı kapatıp yeniden açmıyoruz — cf_clearance çerezi korunuyor.
     */
    async surface() {
        const browser = this.browser;
        if (!browser || !browser.page) return false;

        try {
            const cdp = await browser.page.createCDPSession();
            const { windowId } = await cdp.send('Browser.getWindowForTarget');
            await cdp.send('Browser.setWindowBounds', {
                windowId,
                bounds: { left: 80, top: 60, width: 1366, height: 768, windowState: 'normal' },
            });
            await cdp.detach().catch(() => {});
            await browser.page.bringToFront();
            return true;
        } catch (e) {
            return false;
        }
    }

    /**
     * Yeni tokeni devreye alır. Değiştiyse true.
     * config.AUTH_TOKEN her istekte okunduğu icin cvr/utc imzasi da otomatik uyumlu kalir.
     */
    adopt(token, { force = false } = {}) {
        if (!token || token === config.AUTH_TOKEN) return false;

        // localStorage her zaman DAHA IYI bir token tutmaz: SPA'nin basarisiz
        // bir refresh'i eski/olu tokeni geri yazabiliyor. Calisan bir tokeni
        // daha kisa omurlusuyle degistirmek gercek bir gerileme olur.
        if (!force) {
            const currentExp = JwtUtils.expiresAt(config.AUTH_TOKEN);
            const nextExp = JwtUtils.expiresAt(token);
            if (currentExp && nextExp && !nextExp.isAfter(currentExp)) return false;
        }

        config.AUTH_TOKEN = token;
        this.swapCount++;
        return true;
    }

    /**
     * 401/403 anında çağrılır: sayfa yenilemeden tokeni tazeler.
     * SPA arka planda tokeni döndürmüşse anında yakalar.
     */
    async hotSwap({ force = false } = {}) {
        const fresh = await this.readFromStorage();
        return this.adopt(fresh, { force });
    }

    /**
     * Ucuz doğrulama. Aynı zamanda keep-alive görevi görür:
     * oturumu ve cloudflare clearance'ını canlı tutar.
     */
    async verify() {
        const api = this.api;
        if (!api) return { ok: false, status: 0 };

        try {
            const res = await api.getUserInfo();
            const data = res.data?.value || res.data;
            const ok = res.status === 200 && !!(data && data.userId);

            this.lastStatus = ok ? 'ok' : 'dead';
            this.lastCheckedAt = TimeUtils.now();

            if (ok) {
                this.session.session.userId = data.userId;
                this.session.session.basketId = data.basketId || this.session.session.basketId;
            }
            return { ok, status: res.status, data };
        } catch (e) {
            this.lastStatus = 'dead';
            this.lastCheckedAt = TimeUtils.now();
            return { ok: false, status: 0, error: e.message };
        }
    }

    /**
     * Bekleme döngüsünün nabzı: tokeni tazele + oturumu canlı tut.
     *
     * Token ölmeden ÖNCE yeniler. Eskiden burada sadece localStorage okunuyordu;
     * SPA arka planda hiç yenileme yapmadığı için token sessizce yaşlanıp tam
     * satış anında ölüyordu.
     */
    async beat() {
        const swapped = await this.hotSwap();

        let renewed = false;
        if (this.canRenew() && this.needsRenew()) {
            renewed = (await this.renew()).ok;
        }

        const res = await this.verify();
        return { swapped, renewed, ...res };
    }

    /**
     * PAHALI (~3-10s). SPA'nın refresh akışını tetiklemek için sayfayı yeniler.
     * Asla T-0'a yakın çağırma — sadece warm-up öncesi kurtarma adımı.
     */
    async hardRefresh(timeoutMs = 30000) {
        const browser = this.browser;
        if (!browser || !browser.page) return false;

        // about:blank'i yenilemek yine about:blank verir; SPA hiç açılmaz ve
        // refresh çağrısı asla tetiklenmez. Böyle bir belgede reload değil,
        // siteye gezinme gerekiyor.
        const url = this.pageUrl() || '';
        const onSite = /^https?:\/\//i.test(url) && !/^chrome-error/i.test(url);

        try {
            if (onSite) {
                await browser.page.reload({ waitUntil: 'networkidle2', timeout: timeoutMs });
            } else {
                await browser.page.goto('https://www.passo.com.tr', { waitUntil: 'networkidle2', timeout: timeoutMs });
            }
        } catch (e) { /* gezinme takılsa bile tokeni okumayı dene */ }

        // Reload sırasında SPA kendi refresh çağrısını yapmış olabilir — o çağrı
        // dinleyiciye takıldıysa tarif öğrenilmiştir. remember() olmadan
        // canRenew() false kalır ve öğrenilen tarif boşa gider.
        await this.refresher.remember();

        const fresh = await this.readFromStorage();
        this.adopt(fresh, { force: true });
        return !!fresh;
    }

    /**
     * Refresh tokenin KENDİ ömrü. Access tokeni sonsuza dek çevirebilmemiz
     * buna bağlı: refresh token ölürse yapabileceğimiz hiçbir şey kalmaz.
     * @returns {{present:boolean, opaque:boolean, expiresAt:Object|null, secondsLeft:number|null}}
     */
    refreshTokenInfo() {
        const rt = this.refresher.known.refresh;
        if (!rt) return { present: false, opaque: false, expiresAt: null, secondsLeft: null };

        const exp = JwtUtils.expiresAt(rt);
        return {
            present: true,
            opaque: !exp,                  // JWT değilse ömrünü dışarıdan bilemeyiz
            expiresAt: exp,
            secondsLeft: exp ? JwtUtils.secondsLeft(rt) : null,
        };
    }

    /**
     * Tarif henüz öğrenilmemişse öğrenmeye çalışır.
     *
     * Numara yok: token doğal olarak ölmeye yaklaştığında sayfayı yeniliyoruz.
     * SPA açılışta ömrü kontrol edip KENDİ refresh çağrısını yapıyor, dinleyici
     * de o çağrıyı yakalıyor. Gece boyu süren pusuda bu an kendiliğinden gelir —
     * ama gelmesini beklemek yerine bütçe varken bilerek tetikliyoruz.
     *
     * localStorage'a müdahale edip tokeni sahte olarak "süresi geçmiş"
     * göstermiyoruz: SPA bunu oturum düşmesi sayıp logout akışına girebilir ve
     * refresh tokeni sunucu tarafında da yakabilir.
     */
    async learnIfNeeded({ budgetSec = Infinity, freshnessSec = RENEW_THRESHOLD_SEC, cooldown = true } = {}) {
        if (this.canRenew()) return { attempted: false, learned: true };
        if (budgetSec < RELOAD_MIN_BUDGET_SEC) return { attempted: false, learned: false, reason: 'bütçe yok' };

        // Token hâlâ dinçse SPA yenileme yapmaz; gezinme boşa gider.
        const left = this.secondsLeft();
        if (left !== null && left > freshnessSec) {
            return { attempted: false, learned: false, reason: 'token henüz taze' };
        }

        // Tarif öğrenilemiyorsa her nabızda yeniden denemek pusuyu ele verir.
        if (cooldown && this.lastLearnAt && TimeUtils.now().diff(this.lastLearnAt, 'seconds') < LEARN_COOLDOWN_SEC) {
            return { attempted: false, learned: false, reason: 'öğrenme bekleme süresinde' };
        }

        this.lastLearnAt = TimeUtils.now();
        await this.provoke(Math.min(30000, Math.floor(budgetSec * 500)));
        return { attempted: true, learned: this.canRenew() };
    }

    /**
     * SPA'yı tokeni KULLANMAYA zorlar.
     *
     * Ana sayfayı yenilemek yetmiyor: passo.com.tr/tr hiçbir kimlikli istek
     * atmıyor, dolayısıyla token ölmüş olsa bile interceptor devreye girmiyor
     * ve yakalanacak refresh çağrısı hiç doğmuyor. Giriş korumalı "Biletlerim"
     * sayfası ise açılırken kullanıcının biletlerini çekmek zorunda.
     */
    async provoke(timeoutMs = 30000) {
        const browser = this.browser;
        if (!browser || !browser.page) return false;

        try {
            await browser.page.goto(TokenRefresher.GATED_URL, { waitUntil: 'networkidle2', timeout: timeoutMs });
        } catch (e) { /* gezinme takılsa bile gözlem sürüyor */ }

        // SPA'nın gecikmeli çağrıları networkidle2'den sonra da gelebiliyor.
        await TimeUtils.delay(3000);

        await this.refresher.remember();
        const fresh = await this.readFromStorage();
        this.adopt(fresh, { force: true });

        return this.canRenew();
    }

    /**
     * Warm-up doğrulaması. Sırayla ucuzdan pahalıya kurtarma dener.
     * → { ok, recovered, status }
     */
    async preflight({ budgetSec = Infinity } = {}) {
        // 1) Ucuz: localStorage'da daha iyi bir token var mi?
        await this.hotSwap();
        let res = await this.verify();
        if (res.ok) return { ok: true, recovered: false, status: res.status };

        // 2) Mevcut token reddedildi. Omur karsilastirmasi artik anlamsiz —
        //    localStorage'da ne varsa zorla devreye al ve tekrar dene.
        if (await this.hotSwap({ force: true })) {
            res = await this.verify();
            if (res.ok) return { ok: true, recovered: true, status: res.status };
        }

        // 3) Ucuz ve kesin: refresh token ile yeni token uret (~200ms).
        //    Sayfa yenilemenin aksine butce gerektirmez, T-5sn'de bile guvenli.
        if (this.canRenew()) {
            const renewed = await this.renew();
            if (renewed.ok) {
                res = await this.verify();
                if (res.ok) return { ok: true, recovered: true, renewed: true, status: res.status };
            }
        }

        // 4) Pahali: sayfa yenile. Satis anina yakin yapmak hem hizi oldurur
        //    hem cloudflare challenge riski tasir — sadece butce varsa.
        if (budgetSec < RELOAD_MIN_BUDGET_SEC) {
            return { ok: false, recovered: false, status: res.status, skippedReload: true };
        }

        await this.hardRefresh(Math.min(30000, Math.floor(budgetSec * 500)));
        res = await this.verify();
        return { ok: res.ok, recovered: res.ok, status: res.status };
    }
}

module.exports = TokenGuard;
