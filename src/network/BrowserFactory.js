const fs = require('fs');
const path = require('path');
const PuppeteerClient = require('./PuppeteerClient');

const DEFAULT_PROFILE = path.join(__dirname, '../../data/chrome_profile');

// Cloudflare, puppeteer'ın indirdiği Chromium'u (markasız build, proprietary
// codec yok) anında ayırt ediyor. Sistemde kurulu gerçek Chrome varsa onu kullan.
const CHROME_CANDIDATES = [
    '/usr/bin/google-chrome-stable',
    '/usr/bin/google-chrome',
    '/opt/google/chrome/chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];

const BASE_ARGS = [
    // NOT: --no-sandbox YOK. Sandbox'ı kapatmak Cloudflare'in doğrudan
    // baktığı bot sinyallerinden biri.
    '--disable-blink-features=AutomationControlled',
    '--disable-infobars',
    '--lang=tr-TR',
    '--window-size=1366,768',
];

// ticketingweb.passo.com.tr'ye www.passo.com.tr sayfasından istek atabilmek için
const CORS_ARGS = [
    '--disable-web-security',
    '--disable-features=IsolateOrigins,site-per-process',
];

// Açık tarayıcılar — program beklenmedik şekilde kapanırsa Chrome arkada kalmasın.
const openBrowsers = new Set();
let exitHookInstalled = false;

function track(client) {
    openBrowsers.add(client);

    const origClose = client.close.bind(client);
    client.close = async () => {
        openBrowsers.delete(client);
        await origClose();
    };

    if (exitHookInstalled) return;
    exitHookInstalled = true;
    process.on('exit', () => {
        for (const b of openBrowsers) {
            try { b.browser?.process()?.kill('SIGKILL'); } catch (e) { /* zaten ölmüş */ }
        }
    });
}

function findChrome(explicitPath) {
    const candidates = [explicitPath, process.env.PASSO_CHROME, ...CHROME_CANDIDATES];
    for (const p of candidates) {
        if (p && fs.existsSync(p)) return p;
    }
    return null;
}

/**
 * Passo için ayarlanmış bir tarayıcı açar.
 *
 * @param {Object}  opts
 * @param {boolean} opts.cors        CORS bypass bayrakları (API çağrıları için şart)
 * @param {boolean} opts.background  pencereyi ekran dışına al (görünmez ama headful)
 * @param {boolean} opts.headless    gerçek headless — cloudflare riski yüksek
 * @param {string}  opts.profileDir  chrome profil dizini (oturum burada kalıcı)
 * @param {string}  opts.chromePath  chrome yolu (boşsa otomatik aranır)
 * @param {string[]} opts.extraArgs
 */
async function createBrowser(opts = {}) {
    const {
        cors = false,
        background = false,
        headless = false,
        profileDir = DEFAULT_PROFILE,
        chromePath = '',
        extraArgs = [],
    } = opts;

    const executablePath = findChrome(chromePath);
    const args = [...BASE_ARGS, ...(cors ? CORS_ARGS : []), ...extraArgs];

    // Headless KULLANMIYORUZ: headless Chrome'un UA'sında "HeadlessChrome" geçiyor
    // ve headful'da alınan cf_clearance çerezi geçersiz kalıyor. Görünmezlik için
    // pencereyi ekran dışına atmak yeterli.
    if (background && !headless) args.push('--window-position=-2400,-2400');

    const client = new PuppeteerClient({
        headless: headless ? 'new' : false,
        executablePath: executablePath || undefined,
        channel: executablePath ? undefined : 'chrome',
        userDataDir: profileDir,
        args,
        ignoreDefaultArgs: ['--enable-automation'],
        // Ctrl+C'yi biz yönetiyoruz: bekleme iptal edilince program ölmemeli,
        // menüye dönebilmeli. Temizliği aşağıdaki kayıt defteri üstleniyor.
        handleSIGINT: false,
        handleSIGTERM: false,
        handleSIGHUP: false,
    });

    await client.init();
    track(client);

    // User-Agent'a DOKUNMUYORUZ. Linux'ta çalışıp UA'da "Windows NT 10.0" demek,
    // Client Hints, navigator.userAgentData.platform ve WebGL renderer ile çelişir;
    // Turnstile bu çelişkiyi görünce doğrulamayı düşürür.
    await client.page.setViewport({ width: 1366, height: 768 });

    return client;
}

module.exports = { createBrowser, findChrome, DEFAULT_PROFILE, CORS_ARGS, openBrowsers };
