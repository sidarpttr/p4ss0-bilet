const path = require('path');
const puppeteer = require('puppeteer');
const inquirer = require('inquirer');
const config = require('../../config');
const PuppeteerClient = require('../../network/PuppeteerClient');
const PassoApiClient = require('../../api/PassoApiClient');
const Printer = require('../Printer');
const chalk = require('chalk');

const USER_DATA_DIR = path.join(__dirname, '../../../data/chrome_profile');

const LAUNCH_ARGS = [
    '--no-sandbox',
    '--disable-setuid-sandbox',
    '--disable-blink-features=AutomationControlled',
    '--disable-infobars',
    '--window-size=1366,768',
];

async function createBrowser(extraArgs = [], isHeadless = false) {
    const browser = new PuppeteerClient();
    browser.init = async function () {
        this.browser = await puppeteer.launch({
            headless: isHeadless ? 'new' : false,
            userDataDir: USER_DATA_DIR,
            args: [...LAUNCH_ARGS, ...extraArgs],
            ignoreDefaultArgs: ['--enable-automation'],
        });
        this.page = await this.browser.newPage();
        await this.page.evaluateOnNewDocument(() => {
            Object.defineProperty(navigator, 'webdriver', { get: () => false });
            window.chrome = { runtime: {} };
        });
        await this.page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36');
        await this.page.setViewport({ width: 1366, height: 768 });
    };
    await browser.init();
    return browser;
}

module.exports = {
    name: 'bağlan',
    aliases: ['baglan', 'connect'],
    description: 'tarayıcı oturumunu başlat ve token al',
    usage: 'bağlan',
    createBrowser,

    async execute(args, ctx) {
        const { session } = ctx;

        if (session.session.connected) {
            Printer.warning('zaten bağlı.');
            return;
        }

        try {
            // ── 1. Tarayıcı aç ──
            Printer.newline();
            Printer.step(1, 4, 'tarayıcı açılıyor...');
            Printer.spin('chromium başlatılıyor...');

            const browser = await createBrowser([], false);
            await browser.goto('https://www.passo.com.tr');

            Printer.spinSuccess('tarayıcı hazır.');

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
            ], true);
            await corsBrowser.goto('https://www.passo.com.tr');

            Printer.spinSuccess('CORS bypass aktif.');

            // ── 5. Doğrula ──
            Printer.step(4, 4, 'kullanıcı bilgileri doğrulanıyor...');
            Printer.spin('GetUserInfo çağrılıyor...');

            const api = new PassoApiClient(corsBrowser);
            const res = await api.getUserInfo();
            const data = res.data?.value || res.data;

            session.session.browser = corsBrowser;
            session.session.api = api;
            session.session.connected = true;
            session.session.userId = data?.userId || null;
            session.session.basketId = data?.basketId || null;

            Printer.spinSuccess('doğrulandı.');

            // sonuç kutusu
            Printer.newline();
            const userId = session.session.userId || 'N/A';
            Printer.successBox(
                `  Bağlantı:   ${chalk.white('başarılı')}\n` +
                `  User ID:    ${chalk.white(userId)}\n` +
                `  Tarayıcı:   ${chalk.white('CORS bypass aktif')}`,
                'BAGLANDI'
            );
            Printer.newline();

        } catch (err) {
            Printer.spinFail('bağlantı hatası.');
            Printer.errorBox(err.message, 'BAGLANTI HATASI');
        }
    }
};