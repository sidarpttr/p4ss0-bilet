const puppeteer = require('puppeteer');

class PuppeteerClient {
    constructor() {
        this.browser = null;
        this.page = null;
    }

    async init() {
        this.browser = await puppeteer.launch({ 
            headless: false,  
            args: ['--no-sandbox', '--disable-setuid-sandbox'] 
        });
        this.page = await this.browser.newPage();
        
        // Detaylı network hatasını yakalamak için
        this.page.on('requestfailed', request => {
            if (request.url().includes('api/passoweb')) {
                console.log(`[AĞ HATASI]: ${request.url()} - ${request.failure()?.errorText || 'Bilinmeyen Hata'} (Durum: ${request.response()?.status() || 'Yok'})`);
            }
        });

        await this.page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36');
    }

    async goto(url) {
        await this.page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
    }

    async close() {
        if (this.browser) await this.browser.close();
    }

    /**
     * Executes fetch inside Puppeteer to bypass Cloudflare and headers checks
     */
    async fetch(url, method = 'GET', body = null, headers = {}) {
        const stringifiedBody = body ? JSON.stringify(body) : undefined;
        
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
                try { data = JSON.parse(responseText); } catch(e) { data = responseText; }
                
                return { status: res.status, data: data, ok: res.ok };
            } catch (e) {
                return { status: 500, error: e.toString() };
            }
        }, url, method, stringifiedBody, headers);

        if (response.error) throw new Error(`Puppeteer Fetch Error: ${response.error}`);
        return response;
    }
}

module.exports = PuppeteerClient;
