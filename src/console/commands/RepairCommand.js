const Printer = require('../Printer');
const config = require('../../config');
const TimeUtils = require('../../utils/TimeUtils');
const chalk = require('chalk');

// Passo SPA'sinin oturum anahtarlari — hepsi ayni yerden temizlenmeli.
const SESSION_KEYS = [
    'storage_token',
    'storage_refresh_token',
    'storage_expire_token_date',
    'storage_user_model',
];

/**
 * Bozuk oturum durumunu temizler.
 *
 * Beyaz ekran (sadece PASSO logosu) genelde localStorage'daki bir degerin
 * SPA'nin bekledigi bicimde olmamasindan gelir: acilis sirasinda JSON.parse
 * patlar, uygulama hic kurulmaz. Konsoldan cikip tarayici profilini elle
 * temizlemek yerine anahtarlari burada silip sayfayi yeniliyoruz.
 */
module.exports = {
    name: 'onar',
    aliases: ['repair', 'temizle'],
    description: 'bozuk oturum verisini temizler (beyaz ekran kurtarması)',
    usage: 'onar',

    async execute(args, ctx) {
        const { session } = ctx;
        let browser = session.session.browser;

        // Beyaz ekran senaryosunda "bağlan" giriş sorusunda bloke kalıyor ve
        // kullanıcı hiçbir komut yazamıyor; oradan çıkınca da tarayıcı
        // kapanıyor. Bu komut o yüzden kendi tarayıcısını açabilmeli.
        if (!browser || !browser.page || browser.page.isClosed()) {
            Printer.newline();
            Printer.spin('tarayıcı yok — onarım için açılıyor...');
            try {
                const { createBrowser } = require('./ConnectCommand');
                browser = await createBrowser([], false);
                await browser.goto('https://www.passo.com.tr');
                session.session.browser = browser;
                Printer.spinSuccess('tarayıcı hazır.');
            } catch (e) {
                Printer.spinFail(`tarayıcı açılamadı: ${e.message}`);
                return;
            }
        }

        Printer.newline();
        Printer.spin('mevcut oturum verisi okunuyor...');

        let onceki;
        try {
            onceki = await browser.page.evaluate((keys) => {
                const out = {};
                for (const k of keys) {
                    const v = localStorage.getItem(k);
                    // Degeri BASMIYORUZ — sadece var mi ve bicimi ne.
                    out[k] = v === null ? null : { uzunluk: v.length, tirnakli: v.startsWith('"') };
                }
                return out;
            }, SESSION_KEYS);
        } catch (e) {
            Printer.spinFail(`localStorage okunamadı: ${e.message}`);
            return;
        }

        Printer.spinSuccess('okundu.');
        Printer.newline();

        for (const [k, v] of Object.entries(onceki)) {
            Printer.raw(`    ${chalk.gray(k.padEnd(28))} ` + (v
                ? `${chalk.white(v.uzunluk + ' karakter')} ${v.tirnakli ? chalk.green('(tırnaklı)') : chalk.yellow('(tırnaksız)')}`
                : chalk.gray('yok')));
        }

        Printer.newline();
        Printer.spin('oturum anahtarları temizleniyor...');

        try {
            await browser.page.evaluate((keys) => {
                for (const k of keys) localStorage.removeItem(k);
            }, SESSION_KEYS);
        } catch (e) {
            Printer.spinFail(`temizlenemedi: ${e.message}`);
            return;
        }

        // Bot tarafındaki kopyalar da tutarsız kalmasın.
        config.AUTH_TOKEN = '';
        session.session.connected = false;
        session.tokenGuard.refresher.known = { token: null, refresh: null, expire: null };
        session.tokenGuard.refresher.renewNotBefore = null;

        Printer.spinSuccess('temizlendi.');
        Printer.spin('sayfa yeniden yükleniyor...');

        try {
            await browser.page.goto('https://www.passo.com.tr', { waitUntil: 'networkidle2', timeout: 60000 });
            await TimeUtils.delay(2000);
            Printer.spinSuccess('sayfa yüklendi.');
        } catch (e) {
            Printer.spinFail(`sayfa yüklenemedi: ${e.message}`);
        }

        Printer.newline();
        Printer.successBox(
            `  Oturum verisi temizlendi ve sayfa yenilendi.\n\n` +
            `  Tarayıcıda site ${chalk.white('normal açılıyorsa')} sorun buydu.\n` +
            `  Oradan giriş yap, sonra buraya dönüp ${chalk.cyan('bağlan zorla')} çalıştır.\n\n` +
            `  Hâlâ beyaz ekransa sorun oturum verisinde değil —\n` +
            `  ${chalk.cyan('tanı')} çıktısını al.`,
            'ONARIM TAMAM'
        );
        Printer.newline();
    },
};
