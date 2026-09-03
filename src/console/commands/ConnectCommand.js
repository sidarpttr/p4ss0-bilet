const inquirer = require('inquirer');
const config = require('../../config');
const Settings = require('../../config/Settings');
const BrowserFactory = require('../../network/BrowserFactory');
const PassoApiClient = require('../../api/PassoApiClient');
const Printer = require('../Printer');
const chalk = require('chalk');

/**
 * Konsol komutlarının ortak tarayıcı fabrikası.
 * Gerçek başlatma mantığı src/network/BrowserFactory.js'te; burası eski
 * (extraArgs, background) imzasını koruyan ince bir sarmalayıcı.
 *
 * @param {string[]} extraArgs  ek chrome argümanları (CORS bayrakları dahil)
 * @param {boolean}  background pencereyi ekran dışına al
 * @param {Object}   [opts]     { headless }
 */
async function createBrowser(extraArgs = [], background = false, opts = {}) {
    const settings = Settings.load();

    // Kaçış yolu: pencere yöneticisi ekran dışı konumu kabul etmiyorsa
    // PASSO_HEADLESS=1 ya da HEADLESS ayarı ile headless'a dön (cloudflare riski artar).
    const headless = opts.headless ?? (background && (settings.get('headless') || process.env.PASSO_HEADLESS === '1'));

    return BrowserFactory.createBrowser({
        cors: false,                 // CORS bayrakları çağıran tarafından extraArgs ile veriliyor
        background,
        headless,
        profileDir: settings.get('profileDir'),
        chromePath: settings.get('chromePath'),
        extraArgs,
    });
}

const findChrome = BrowserFactory.findChrome;

module.exports = {
    name: 'bağlan',
    aliases: ['baglan', 'connect'],
    description: 'tarayıcı oturumunu başlat ve token al',
    usage: 'bağlan [zorla]',
    createBrowser,
    findChrome,

    async execute(args, ctx) {
        const { session } = ctx;

        const zorla = ['zorla', 'yeniden', 'force'].includes((args[0] || '').toLowerCase());

        if (session.session.connected) {
            // "Bağlı" bayrağı bağlanma anında konuyor ve bir daha sorgulanmıyordu.
            // Token öldüğünde kullanıcı çıkmaza giriyordu: bağlan "zaten bağlı"
            // diyor, ama oturum fiilen ölü. Ölü tokende yeniden bağlanmak serbest.
            const left = session.tokenGuard.secondsLeft();
            const olu = left !== null && left <= 0;

            if (!olu && !zorla) {
                Printer.warning('zaten bağlı. yine de yeniden bağlanmak için: "bağlan zorla"');
                return;
            }

            Printer.warning(olu
                ? 'token ölmüş — oturum yeniden kuruluyor.'
                : 'yeniden bağlanılıyor.');

            await session.session.browser?.close().catch(() => {});
            session.session.connected = false;
            session.session.browser = null;
            session.session.api = null;
            config.AUTH_TOKEN = '';
        }

        try {
            // ── 1. Tarayıcı aç ──
            Printer.newline();
            Printer.step(1, 4, 'tarayıcı açılıyor...');
            Printer.spin('chromium başlatılıyor...');

            const browser = await createBrowser([], false);

            // Giriş sayfasına gitmeden bağlan: login yanıtındaki tokenler de
            // dinleyiciden geçsin, refresh tarifi ilk andan itibaren öğrenilsin.
            await session.tokenGuard.attachRefresher(browser.page);
            await browser.goto('https://www.passo.com.tr');

            const chromePath = findChrome();
            Printer.spinSuccess(
                chromePath
                    ? `tarayıcı hazır. ${chalk.gray('(sistem chrome)')}`
                    : `tarayıcı hazır. ${chalk.yellow('(sistem chrome bulunamadı - cloudflare takılabilir)')}`
            );

            // ── 2. Kullanıcı giriş yapsın ──
            Printer.newline();
            Printer.warningBox(
                '  Passo hesabına giriş yap.\n' +
                '  Bitince buraya dön ve ENTER bas.',
                'GIRIS GEREKLI'
            );
            Printer.newline();

            await inquirer.prompt([{
                type: 'input',
                name: 'ok',
                message: chalk.cyan('Giriş yaptım →'),
            }]);

            // ── 3. Token al ──
            Printer.step(2, 4, 'token alınıyor...');
            Printer.spin('localStorage okunuyor...');

            const token = await browser.page.evaluate(() => {
                const raw = localStorage.getItem('storage_token');
                if (!raw) return null;
                return raw.replace(/^"|"$/g, '').replace(/^Bearer\s+/i, '');
            });

            if (!token) {
                Printer.spinFail('token bulunamadı.');
                Printer.errorBox('passo\'ya giriş yapıldığından emin ol.', 'HATA');
                await browser.close();
                return;
            }

            config.AUTH_TOKEN = token;
            Printer.spinSuccess(`token alındı: ${chalk.gray(token.slice(0, 30) + '...')}`);

            // ── 4. CORS bypass restart ──
            Printer.step(3, 4, 'CORS bypass için tarayıcı yeniden başlatılıyor...');
            Printer.spin('chromium restart (arkaplanda)...');

            await browser.close();

            const corsBrowser = await createBrowser([
                '--disable-web-security',
                '--disable-features=IsolateOrigins,site-per-process',
            ], true, { headless: !!session.options.HEADLESS });

            // Dinleyiciler sayfaya özel — tarayıcı değişti, yeniden bağla.
            await session.tokenGuard.attachRefresher(corsBrowser.page);
            await corsBrowser.goto('https://www.passo.com.tr');

            Printer.spinSuccess('CORS bypass aktif.');

            // ── 5. Doğrula ──
            Printer.step(4, 4, 'kullanıcı bilgileri doğrulanıyor...');
            Printer.spin('GetUserInfo çağrılıyor...');

            const api = new PassoApiClient(corsBrowser, {
                genreId: session.options.GENRE_ID,
            });
            const res = await api.getUserInfo();
            const data = res.data?.value || res.data;

            session.session.browser = corsBrowser;
            session.session.api = api;

            // Dogrulama GERCEKTEN gecmeden "bagli" demiyoruz. Aksi halde olu bir
            // tokenle bagli gorunup hatayi ancak satis aninda ogreniriz.
            if (!(res.status === 200 && data && data.userId)) {
                config.AUTH_TOKEN = '';
                session.session.connected = false;
                session.session.browser = null;
                session.session.api = null;

                Printer.spinFail(`doğrulama başarısız (HTTP ${res.status}).`);
                Printer.errorBox(
                    `  Token alındı ama Passo kabul etmedi.\n` +
                    `  Giriş tamamlanmamış olabilir — tekrar ${chalk.cyan('bağlan')} dene.`,
                    'DOGRULAMA BASARISIZ'
                );
                await corsBrowser.close().catch(() => {});
                return;
            }

            session.session.connected = true;
            session.session.userId = data.userId;
            session.session.basketId = data.basketId || null;

            Printer.spinSuccess('doğrulandı.');

            // sonuç kutusu
            Printer.newline();
            const userId = session.session.userId || 'N/A';
            const guard = session.tokenGuard;
            await guard.refresher.remember();

            Printer.successBox(
                `  Bağlantı:   ${chalk.white('başarılı')}\n` +
                `  User ID:    ${chalk.white(userId)}\n` +
                `  Tarayıcı:   ${chalk.white('CORS bypass aktif')}\n` +
                `  Yenileme:   ${guard.canRenew()
                    ? chalk.white('aktif (refresh token ile)')
                    : chalk.yellow('pasif — tarif henüz öğrenilmedi')}`,
                'BAGLANDI'
            );

            if (!guard.canRenew()) {
                Printer.newline();
                Printer.warningBox(
                    `  Bot henüz tokeni KENDİ yenileyemiyor; sadece Passo'nun\n` +
                    `  yenilemesini bekleyebiliyor. Bir kez ${chalk.cyan('yenile')} çalıştır:\n` +
                    `  Passo'nun refresh çağrısı yakalanıp kalıcı olarak öğrenilir.`,
                    '⚠ REFRESH TARIFI YOK'
                );
            }
            Printer.newline();

        } catch (err) {
            Printer.spinFail('bağlantı hatası.');
            Printer.errorBox(err.message, 'BAGLANTI HATASI');
        }
    }
};