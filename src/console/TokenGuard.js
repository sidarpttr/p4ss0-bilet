const config = require('../config');
const JwtUtils = require('../utils/JwtUtils');
const TimeUtils = require('../utils/TimeUtils');

// Sayfa yenilemeyi göze almak için gereken en az süre (sn).
const RELOAD_MIN_BUDGET_SEC = 40;

/**
 * Oturum tokenini canlı tutar.
 *
 * Temel kural: token T-0'da tazelenmez, bekleme boyunca tazelenir.
 * - hotSwap()     ~10ms  → localStorage'dan oku, 401 anında bile kullanılabilir
 * - beat()        ~100ms → hotSwap + GetUserInfo (keep-alive), bekleme döngüsünde
 * - hardRefresh() ~3-10s → sayfa reload, SADECE warm-up öncesi
 */
class TokenGuard {
    constructor(session) {
        this.session = session;
        this.lastCheckedAt = null;
        this.lastStatus = 'unknown';   // 'ok' | 'dead' | 'unknown'
        this.swapCount = 0;
        this.lastReadError = null;
    }

    get browser() { return this.session.session.browser; }
    get api()     { return this.session.session.api; }
    get token()   { return config.AUTH_TOKEN; }

    expiresAt()   { return JwtUtils.expiresAt(config.AUTH_TOKEN); }
    secondsLeft() { return JwtUtils.secondsLeft(config.AUTH_TOKEN); }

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
     * localStorage'dan token okur. Sayfa yenilemez — maliyeti milisaniye.
     */
    async readFromStorage() {
        const browser = this.browser;
        if (!browser || !browser.page) {
            this.lastReadError = 'tarayıcı yok';
            return null;
        }

        try {
            const token = await browser.page.evaluate(() => {
                const raw = localStorage.getItem('storage_token');
                if (!raw) return null;
                return raw.replace(/^"|"$/g, '').replace(/^Bearer\s+/i, '');
            });
            this.lastReadError = null;
            return token;
        } catch (e) {
            // Tarayıcı çökmesi ile "localStorage boş" tamamen farklı sorunlar;
            // ikisini de sessizce null'a düşürmek teşhisi imkânsız kılıyordu.
            this.lastReadError = e.message;
            return null;
        }
    }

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
     */
    async beat() {
        const swapped = await this.hotSwap();
        const res = await this.verify();
        return { swapped, ...res };
    }

    /**
     * PAHALI (~3-10s). SPA'nın refresh akışını tetiklemek için sayfayı yeniler.
     * Asla T-0'a yakın çağırma — sadece warm-up öncesi kurtarma adımı.
     */
    async hardRefresh(timeoutMs = 30000) {
        const browser = this.browser;
        if (!browser || !browser.page) return false;

        try {
            await browser.page.reload({ waitUntil: 'networkidle2', timeout: timeoutMs });
        } catch (e) { /* reload takılsa bile tokeni okumayı dene */ }

        const fresh = await this.readFromStorage();
        this.adopt(fresh, { force: true });
        return !!fresh;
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

        // 3) Pahali: sayfa yenile. Satis anina yakin yapmak hem hizi oldurur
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
