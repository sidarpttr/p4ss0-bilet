const puppeteer = require('puppeteer');

/**
 * Passo API'sine tarayıcı içinden istek atan ince katman.
 * İstekler sayfa bağlamından gidiyor: cloudflare clearance çerezi,
 * TLS parmak izi ve header sırası gerçek tarayıcınınkiyle aynı kalıyor.
 */
class PuppeteerClient {
    /**
     * @param {Object} [launchOptions] puppeteer.launch seçenekleri.
     *        Verilmezse eski davranış (görünür pencere) korunur.
     */
    constructor(launchOptions = null) {
        this.browser = null;
        this.page = null;
        this.launchOptions = launchOptions;
        this.verbose = false;
    }

    async init() {
        this.browser = await puppeteer.launch(this.launchOptions || {
            headless: false,
            args: ['--no-sandbox', '--disable-setuid-sandbox'],
        });

        // Puppeteer'ın açtığı ilk sekmeyi kullan; newPage() fazladan
        // about:blank sekmesi bırakıyor.
        //
        // Ama kalıcı profil chrome://new-tab-page gibi bir sekmeyle açılabiliyor
        // ve o belgede localStorage "SecurityError: Access is denied" atıyor —
        // token makinesinin tamamı körelir. Storage verebilecek bir sekme seç.
        const pages = await this.browser.pages();
        const usable = (p) => {
            try { return /^(https?:|about:blank$)/i.test(p.url()); } catch (e) { return false; }
        };

        this.page = pages.find(p => /^https?:/i.test(p.url()))   // en iyisi: zaten bir sitede
            || pages.find(usable)                                 // olmadı: about:blank de gezinebilir
            || await this.browser.newPage();                      // hiçbiri yoksa temiz sekme aç

        this.page.on('requestfailed', request => {
            if (this.verbose && request.url().includes('api/passoweb')) {
                console.log(`[AĞ HATASI]: ${request.url()} - ${request.failure()?.errorText || 'Bilinmeyen Hata'}`);
            }
        });
    }

    async goto(url, options = {}) {
        await this.page.goto(url, { waitUntil: 'networkidle2', timeout: 60000, ...options });
    }

    isAlive() {
        return !!(this.browser && this.browser.connected !== false && this.page && !this.page.isClosed());
    }

    async close() {
        if (this.browser) {
            try { await this.browser.close(); } catch (e) { /* zaten kapalı */ }
        }
        this.browser = null;
        this.page = null;
    }

    /**
     * Cloudflare ve header kontrollerini aşmak için fetch'i sayfa içinde çalıştırır.
     * @returns {Promise<{status:number, data:any, ok:boolean, date:string|null, elapsedMs:number}>}
     */
    async fetch(url, method = 'GET', body = null, headers = {}) {
        const stringifiedBody = body ? JSON.stringify(body) : undefined;
        const startedAt = Date.now();

        const response = await this.page.evaluate(async (fetchUrl, fetchMethod, fetchBody, customHeaders) => {
            try {
                const fetchOptions = {
                    method: fetchMethod,
                    credentials: 'include',
                    headers: {
                        'Accept': 'application/json, text/plain, */*',
                        'Accept-Language': 'tr-TR,tr;q=0.9,en-US;q=0.8,en;q=0.7',
                        ...customHeaders
                    }
                };

                if (fetchMethod !== 'GET' && fetchMethod !== 'HEAD') {
                    fetchOptions.headers['Content-Type'] = 'application/json';
                    fetchOptions.body = fetchBody;
                }

                const res = await fetch(fetchUrl, fetchOptions);
                const responseText = await res.text();
                let data = null;
                try { data = JSON.parse(responseText); } catch (e) { data = responseText; }

                // sunucu saati — yerel saat kalibrasyonu için
                return { status: res.status, data, ok: res.ok, date: res.headers.get('date') || null };
            } catch (e) {
                return { status: 0, error: e.toString() };
            }
        }, url, method, stringifiedBody, headers);

        if (response.error) throw new Error(`Puppeteer Fetch Error: ${response.error}`);
        response.elapsedMs = Date.now() - startedAt;
        return response;
    }
}

module.exports = PuppeteerClient;
