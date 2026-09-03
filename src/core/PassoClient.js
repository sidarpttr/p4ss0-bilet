const EventEmitter = require('events');
const moment = require('moment');

const config = require('../config');
const Settings = require('../config/Settings');
const { createBrowser, findChrome } = require('../network/BrowserFactory');
const PassoApiClient = require('../api/PassoApiClient');
const TokenGuard = require('../console/TokenGuard');
const TimeUtils = require('../utils/TimeUtils');
const JwtUtils = require('../utils/JwtUtils');
const ClockSync = require('./ClockSync');
const { PassoError } = require('./errors');

const AUTH_FAIL = [401, 403];

/**
 * Passo istemcisi — konsoldan bağımsız, programatik olarak kullanılabilir çekirdek.
 *
 *   const client = new PassoClient(settings.all());
 *   client.on('log', e => console.log(e.message));
 *   await client.connect();                       // profildeki oturumu kullanır
 *   const res = await client.run({ eventId: '11711', at: moment, seats: 2 });
 *   await client.close();
 *
 * Tüm ilerleme `log` / `phase` / `tick` olaylarıyla dışarı verilir; sınıf hiçbir
 * şey yazdırmaz. CLI ve etkileşimli konsol aynı çekirdeği kullanır.
 */
class PassoClient extends EventEmitter {
    constructor(options = {}) {
        super();
        this.options = { ...Settings.defaults(), ...options };

        // TokenGuard'ın beklediği şekil (SessionManager ile aynı sözleşme)
        this.session = {
            browser:   null,
            api:       null,
            userId:    null,
            basketId:  null,
            connected: false,
        };

        this.guard = new TokenGuard(this);
        this.clockOffsetMs = 0;
        this.clockInfo = null;
    }

    get api()     { return this.session.api; }
    get browser() { return this.session.browser; }

    // ── olaylar ─────────────────────────────────────────

    log(level, code, message, data = {}) {
        this.emit('log', { level, code, message, at: new Date(), ...data });
    }

    phase(name, data = {}) {
        this.emit('phase', { phase: name, at: new Date(), ...data });
    }

    // ── zaman ───────────────────────────────────────────

    /** Sunucu saatine göre düzeltilmiş şimdi. */
    now() {
        return moment().add(this.clockOffsetMs, 'milliseconds');
    }

    _checkAbort(signal) {
        if (signal && signal.aborted) {
            throw new PassoError('ABORTED', 'işlem iptal edildi.');
        }
    }

    // ── bağlantı ────────────────────────────────────────

    /**
     * @param {Object} opts
     * @param {boolean} opts.interactive  oturum yoksa giriş için pencere aç ve bekle
     * @param {number}  opts.loginTimeoutSec
     * @param {AbortSignal} opts.signal
     */
    async connect(opts = {}) {
        const interactive = !!opts.interactive;
        const loginTimeoutSec = opts.loginTimeoutSec || this.options.loginTimeoutSec;

        if (this.session.connected && this.browser && this.browser.isAlive()) {
            return this.status();
        }

        this.phase('connect');

        if (!findChrome(this.options.chromePath)) {
            this.log('warn', 'chrome.missing',
                'sistem Chrome\'u bulunamadı; puppeteer chromium\'u kullanılacak (cloudflare takılabilir).');
        }

        // 1) Profilde oturum var mı? Görünmez pencere, hiç rahatsız etmeden dene.
        await this._openBrowser({ visible: false, cors: true });
        await this.guard.hotSwap();

        let check = config.AUTH_TOKEN ? await this.guard.verify() : { ok: false, status: 0 };

        if (!check.ok && interactive) {
            this.log('warn', 'auth.required', 'geçerli oturum yok, giriş penceresi açılıyor...');
            await this._loginFlow({ loginTimeoutSec, signal: opts.signal });
            check = await this.guard.verify();
        }

        if (!check.ok) {
            await this.close();
            throw new PassoError('AUTH_REQUIRED',
                'Passo oturumu yok veya süresi dolmuş. `passo giriş` komutuyla bir kez giriş yap.',
                { status: check.status });
        }

        this.session.connected = true;
        this.log('success', 'connect.ok', `bağlandı (User ID: ${this.session.userId}).`, {
            userId: this.session.userId,
            basketId: this.session.basketId,
        });

        await this.syncClock();
        return this.status();
    }

    /** Görünür pencere aç, kullanıcı giriş yapana kadar localStorage'ı yokla. */
    async _loginFlow({ loginTimeoutSec, signal }) {
        await this.close();

        // Giriş penceresi CORS bayrakları OLMADAN açılır: passo'nun giriş akışı
        // ve cloudflare doğrulaması normal tarayıcı davranışı bekliyor.
        await this._openBrowser({ visible: true, cors: false });

        this.phase('login', { timeoutSec: loginTimeoutSec });
        this.emit('login-required', { timeoutSec: loginTimeoutSec });
        this.log('info', 'login.waiting',
            `tarayıcıda Passo hesabına giriş yap. giriş algılanınca otomatik devam edilecek (en fazla ${loginTimeoutSec}sn).`);

        const deadline = Date.now() + loginTimeoutSec * 1000;
        let token = null;

        while (Date.now() < deadline) {
            this._checkAbort(signal);
            if (!this.browser || !this.browser.isAlive()) {
                throw new PassoError('BROWSER', 'giriş penceresi kapatıldı.');
            }

            token = await this.guard.readFromStorage();
            const secondsLeft = token ? JwtUtils.secondsLeft(token) : null;
            if (token && (secondsLeft === null || secondsLeft > 0)) break;

            token = null;
            this.emit('tick', { phase: 'login', remainingMs: deadline - Date.now() });
            await TimeUtils.sleep(1500, signal);
        }

        if (!token) {
            await this.close();
            throw new PassoError('TIMEOUT', 'giriş için verilen süre doldu.');
        }

        this.guard.adopt(token);
        this.log('success', 'login.captured', 'giriş algılandı, oturum alındı.');

        // 2) API çağrıları için CORS bypass'lı görünmez pencereye geç.
        await this.close();
        await this._openBrowser({ visible: false, cors: true });
        await this.guard.hotSwap();
    }

    async _openBrowser({ visible, cors }) {
        try {
            const browser = await createBrowser({
                cors,
                background: !visible,
                headless: !visible && this.options.headless,
                profileDir: this.options.profileDir,
                chromePath: this.options.chromePath,
            });
            await browser.goto(this.options.siteUrl);

            this.session.browser = browser;
            this.session.api = new PassoApiClient(browser, {
                baseUrl: this.options.baseUrl,
                genreId: this.options.genreId,
            });
        } catch (e) {
            throw new PassoError('BROWSER', `tarayıcı açılamadı: ${e.message}`);
        }
    }

    /** Satın alma için tarayıcıyı ekrana getirir (oturum korunur). */
    async surface() {
        await this.close({ keepConnected: true });
        await this._openBrowser({ visible: true, cors: true });
        await this.guard.hotSwap();
        this.log('info', 'browser.visible', 'tarayıcı ekrana getirildi.');
        return this.browser;
    }

    async close({ keepConnected = false } = {}) {
        if (this.session.browser) {
            await this.session.browser.close();
            this.session.browser = null;
        }
        this.session.api = null;
        if (!keepConnected) this.session.connected = false;
    }

    async syncClock() {
        if (!this.options.clockSync) return null;

        const info = await ClockSync.measure(this.browser, this.options.siteUrl);
        this.clockInfo = info;

        if (!info) {
            this.log('warn', 'clock.unknown', 'sunucu saati okunamadı, yerel saat kullanılacak.');
            return null;
        }

        if (Math.abs(info.offsetMs) >= this.options.clockSyncMinMs) {
            this.clockOffsetMs = info.offsetMs;
            this.log('warn', 'clock.offset',
                `yerel saat sunucudan ${info.offsetMs > 0 ? '' : '+'}${-info.offsetMs}ms sapmış — düzeltme uygulandı.`,
                { offsetMs: info.offsetMs, rttMs: info.rttMs });
        } else {
            this.log('info', 'clock.ok', `saat senkron (sapma ${info.offsetMs}ms).`, { offsetMs: info.offsetMs });
        }
        return info;
    }

    status() {
        const exp = this.guard.expiresAt();
        return {
            connected:  this.session.connected,
            userId:     this.session.userId,
            basketId:   this.session.basketId,
            browser:    !!(this.browser && this.browser.isAlive()),
            token: {
                present:      !!config.AUTH_TOKEN,
                expiresAt:    exp ? exp.toISOString() : null,
                secondsLeft:  this.guard.secondsLeft(),
                refreshCount: this.guard.swapCount,
            },
            clockOffsetMs: this.clockOffsetMs,
        };
    }

    // ── veri ────────────────────────────────────────────

    /** 401/403'te tokeni tazeleyip bir kez daha dener. */
    async _request(label, fn) {
        let res;
        try {
            res = await fn();
        } catch (e) {
            throw new PassoError('API', `${label}: ${e.message}`);
        }

        if (res && AUTH_FAIL.includes(res.status)) {
            const swapped = await this.guard.hotSwap();
            if (swapped) this.log('info', 'token.swap', `token tazelendi (#${this.guard.swapCount}).`);
            res = await fn();
            if (res && AUTH_FAIL.includes(res.status)) {
                throw new PassoError('AUTH_REQUIRED', `${label}: oturum reddedildi (HTTP ${res.status}).`);
            }
        }
        return res;
    }

    /**
     * Etkinlikleri sayfalayarak çeker. `query` verilirse Türkçe karakter
     * duyarsız olarak isimde arar.
     */
    async listEvents({ query = '', limit = 100, maxPages = 4, genreId } = {}) {
        const pageSize = 50;
        const all = [];

        for (let page = 0; page < maxPages; page++) {
            const res = await this._request('etkinlik listesi', () =>
                this.api.getAllEvents({ from: page * pageSize, size: pageSize, genreId }));

            const list = res.data?.valueList || res.data?.data?.valueList;
            if (!Array.isArray(list) || list.length === 0) break;

            all.push(...list.map(e => ({
                id:   String(e.id || e.eventId || ''),
                name: e.name || e.eventName || '',
                date: e.eventDate || e.date || '',
                raw:  e,
            })));

            if (list.length < pageSize) break;
        }

        const filtered = query
            ? all.filter(e => TimeUtils.fold(e.name).includes(TimeUtils.fold(query)))
            : all;

        return filtered.slice(0, limit);
    }

    async resolveEvent({ eventId, team } = {}) {
        if (eventId) return { id: String(eventId), name: team || null, source: 'id' };

        if (!team) {
            throw new PassoError('USAGE', 'hedef yok: --event <id> ya da --team <ad> vermelisin.');
        }

        const matches = await this.listEvents({ query: team, limit: 5 });
        if (matches.length === 0) {
            throw new PassoError('TARGET_NOT_FOUND', `"${team}" ile eşleşen etkinlik bulunamadı.`);
        }

        const hit = matches[0];
        this.log('info', 'event.resolved', `maç bulundu: ${hit.name} (ID: ${hit.id})`, { eventId: hit.id, name: hit.name });
        return { id: hit.id, name: hit.name, source: 'search', alternatives: matches.slice(1) };
    }

    async listCategories(eventId) {
        const res = await this._request('kategoriler', () => this.api.getCategories(eventId));
        const cats = res.data?.valueList || res.data?.data?.valueList;
        if (!Array.isArray(cats)) return [];

        return cats
            .map(c => ({
                id:        c.id || c.seatCategoryId,
                variantId: c.variantId || c.seatCategoryVariantId || null,
                name:      c.name || c.categoryName || '',
                price:     c.price || 0,
                available: c.availableCount,
                raw:       c,
            }))
            .sort((a, b) => (a.price || 0) - (b.price || 0));
    }

    /**
     * Ucuzdan pahalıya kategorileri tarayıp satın alınabilir ilk bloğu bulur.
     * @returns {Promise<Object|null>}
     */
    async findAvailability(eventId, { categories = null, signal, categoryDelayMs = 250 } = {}) {
        const cats = categories || await this.listCategories(eventId);

        for (const cat of cats) {
            this._checkAbort(signal);

            let variantId = cat.variantId;
            if (!variantId) {
                try {
                    const vRes = await this._request('varyantlar', () => this.api.getVariants(eventId, cat.id));
                    const vList = vRes.data?.value?.variants || vRes.data?.valueList || vRes.data?.value || vRes.data;
                    if (Array.isArray(vList) && vList.length > 0) {
                        variantId = vList[0].id || vList[0].seatCategoryVariantId;
                    }
                } catch (e) {
                    this.log('warn', 'variant.error', `varyant hatası (kategori ${cat.id}): ${e.message}`);
                }
            }

            if (!variantId) continue;

            try {
                const bRes = await this._request('bloklar', () => this.api.getBlocks(eventId, cat.id));
                const blocks = bRes.data?.valueList || bRes.data?.items || bRes.data?.data?.valueList;

                if (Array.isArray(blocks) && blocks.length > 0) {
                    const blockId = blocks[0].id || blocks[0].blockId;
                    this.log('success', 'block.found',
                        `blok bulundu: ${blockId} (kategori: ${cat.name || cat.id})`,
                        { blockId, seatCategoryId: cat.id, variantId });
                    return {
                        blockId,
                        seatCategoryId: cat.id,
                        variantId,
                        category: { id: cat.id, name: cat.name, price: cat.price },
                    };
                }
            } catch (e) {
                this.log('warn', 'block.error', `blok hatası (kategori ${cat.id}): ${e.message}`);
            }

            if (categoryDelayMs) await TimeUtils.sleep(categoryDelayMs, signal);
        }

        return null;
    }

    async addToBasket({ eventId, blockId, seatCategoryId, variantId, seats = 1 }) {
        const res = await this._request('sepete ekleme', () =>
            this.api.addBestSeatsToBasket(eventId, blockId, seatCategoryId, variantId, seats));

        // Passo hatayi HTTP 200 + {"isError":true} olarak da donduruyor.
        // `!data.error` bakmak hicbir zaman calismadi: o alan hic yok.
        const ok = PassoApiClient.isSuccess(res);
        return { ok, status: res.status, data: res.data, message: ok ? null : PassoApiClient.errorMessage(res) };
    }

    // ── akış ────────────────────────────────────────────

    /**
     * Satış anı akışı: hedefi çöz → blok bul → sepete ekle.
     * Süre bitene kadar bırakmaz; stok akışını yakalamak için baştan dener.
     */
    async acquire({ eventId, team, seats, deadlineMs, dryRun = false, signal, categoryDelayMs } = {}) {
        const wanted = Math.max(1, parseInt(seats || this.options.seats, 10) || 1);
        const budget = deadlineMs ?? this.options.deadlineSec * 1000;
        const endsAt = Date.now() + budget;
        const startedAt = Date.now();

        this.phase('acquire', { seats: wanted, deadlineMs: budget, dryRun });

        let attempts = 0;
        let target = null;
        let lastError = null;

        while (Date.now() < endsAt) {
            this._checkAbort(signal);
            attempts++;

            try {
                if (!target) target = await this.resolveEvent({ eventId, team });

                const slot = await this.findAvailability(target.id, { signal, categoryDelayMs });
                if (!slot) {
                    lastError = new PassoError('NO_STOCK', 'hiçbir kategoride uygun blok yok.');
                    this.log('warn', 'stock.empty', `deneme #${attempts}: uygun blok yok, tekrar taranıyor...`);
                    await TimeUtils.sleep(400, signal);
                    continue;
                }

                if (dryRun) {
                    this.log('success', 'dryrun.ok', 'prova: blok bulundu, sepete EKLENMEDİ.');
                    return {
                        ok: true, dryRun: true, attempts,
                        eventId: target.id, eventName: target.name,
                        seats: wanted, ...slot,
                        elapsedMs: Date.now() - startedAt,
                    };
                }

                const added = await this.addToBasket({ ...slot, eventId: target.id, seats: wanted });

                if (added.ok) {
                    this.log('success', 'basket.ok', `sepete eklendi (${wanted} bilet).`);
                    return {
                        ok: true, dryRun: false, attempts,
                        eventId: target.id, eventName: target.name,
                        seats: wanted, ...slot,
                        response: added.data,
                        elapsedMs: Date.now() - startedAt,
                    };
                }

                lastError = new PassoError('NO_STOCK',
                    `sepete eklenemedi: ${added.message}`, { response: added.data });
                this.log('warn', 'basket.retry',
                    `deneme #${attempts} başarısız: ${added.message}`,
                    { response: added.data });
                await TimeUtils.sleep(300, signal);

            } catch (err) {
                if (err instanceof PassoError && ['ABORTED', 'USAGE'].includes(err.code)) throw err;

                lastError = err;
                this.log('warn', 'attempt.error', `deneme #${attempts}: ${err.message}`);

                if (err instanceof PassoError && err.code === 'AUTH_REQUIRED') {
                    await this.guard.hotSwap();
                }
                await TimeUtils.sleep(500, signal);
            }
        }

        throw lastError instanceof PassoError
            ? lastError
            : new PassoError('TIMEOUT', `süre doldu (${TimeUtils.humanize(budget)}), bilet alınamadı.`);
    }

    /**
     * Hedef saate kadar bekler. Bekleme boyunca tokeni canlı tutar,
     * son 5 saniyede hassas geri sayıma geçer.
     */
    async waitUntil(targetMoment, { warmupSec, heartbeatSec, signal } = {}) {
        const warmup = (warmupSec ?? this.options.warmupSec) * 1000;
        const heartbeat = (heartbeatSec ?? this.options.heartbeatSec) * 1000;

        const warmupAt = targetMoment.clone().subtract(warmup, 'milliseconds');
        const tokenExp = this.guard.expiresAt();

        if (tokenExp && tokenExp.isBefore(targetMoment)) {
            this.log('warn', 'token.expiry',
                `token hedef saatten önce (${tokenExp.format('DD.MM HH:mm:ss')}) ölüyor; ` +
                `bekleme boyunca tazelenmeye çalışılacak.`);
        }

        // ── uzun bekleme: nabız + geri sayım ──
        if (this.now().isBefore(warmupAt)) {
            this.phase('wait', { untilMs: warmupAt.diff(this.now()) });
            let nextBeat = Date.now() + heartbeat;

            while (this.now().isBefore(warmupAt)) {
                this._checkAbort(signal);
                this.emit('tick', { phase: 'wait', remainingMs: targetMoment.diff(this.now()) });
                await TimeUtils.sleep(1000, signal);

                if (Date.now() < nextBeat) continue;
                nextBeat = Date.now() + heartbeat;

                const beat = await this.guard.beat();
                if (beat.ok) {
                    if (beat.swapped) this.log('info', 'token.swap', `token tazelendi (#${this.guard.swapCount}).`);
                    continue;
                }

                this.log('warn', 'token.dead', `oturum doğrulanamadı (HTTP ${beat.status}), kurtarılıyor...`);
                const budgetSec = warmupAt.diff(this.now(), 'seconds');
                const rescue = await this.guard.preflight({ budgetSec });
                if (rescue.ok) {
                    this.log('success', 'token.rescued', 'oturum kurtarıldı.');
                } else {
                    this.emit('session-lost', { status: rescue.status, secondsToTarget: targetMoment.diff(this.now(), 'seconds') });
                    this.log('error', 'token.lost',
                        'oturum düştü. `passo giriş` ile yeniden giriş yap — bot beklemeye devam ediyor.');
                }
            }
        }

        // ── warm-up: son pahalı kontrol ──
        this.phase('warmup', { seconds: Math.round(warmup / 1000) });
        const pre = await this.guard.preflight({
            budgetSec: targetMoment.diff(this.now(), 'seconds'),
        });

        if (pre.ok) {
            const left = this.guard.secondsLeft();
            this.log('success', 'warmup.ok',
                left === null ? 'oturum canlı, tetik hazır.' : `oturum canlı (token ömrü ${left}sn).`);
        } else {
            this.log('error', 'warmup.fail',
                `oturum warm-up'ta doğrulanamadı (HTTP ${pre.status}). yine de denenecek.`);
        }

        // ── hassas geri sayım ──
        this.phase('countdown');
        while (this.now().isBefore(targetMoment)) {
            this._checkAbort(signal);
            const remaining = targetMoment.diff(this.now(), 'milliseconds');
            this.emit('tick', { phase: 'countdown', remainingMs: remaining });
            await TimeUtils.sleep(remaining > 2000 ? 100 : 5, signal);
        }

        this.phase('fire', { at: this.now().format('HH:mm:ss.SSS') });
    }

    /**
     * Uçtan uca: (gerekirse) bekle → satın al.
     * @returns {Promise<Object>} acquire sonucu
     */
    async run({ eventId, team, at, seats, deadlineMs, dryRun, signal, warmupSec, heartbeatSec, categoryDelayMs } = {}) {
        if (at) {
            const target = moment.isMoment(at) ? at.clone() : moment(at);
            if (!target.isValid()) throw new PassoError('USAGE', 'geçersiz hedef zaman.');

            if (target.isAfter(this.now())) {
                await this.waitUntil(target, { warmupSec, heartbeatSec, signal });
            } else {
                this.log('warn', 'time.past', 'hedef saat geçmişte, beklemeden atılıyor.');
            }
        }

        return this.acquire({ eventId, team, seats, deadlineMs, dryRun, signal, categoryDelayMs });
    }
}

module.exports = PassoClient;
