const Printer = require('../Printer');
const { createBrowser } = require('./ConnectCommand');
const PassoApiClient = require('../../api/PassoApiClient');

module.exports = {
    name: 'tarayıcı',
    aliases: ['tarayici', 'browser'],
    description: 'arkaplanda çalışan tarayıcıyı ekrana getirir',
    usage: 'tarayıcı',

    async execute(args, ctx) {
        const { session } = ctx;

        if (!session.session.connected || !session.session.browser) {
            Printer.warning('aktif bir tarayıcı oturumu yok. önce "bağlan" komutunu kullanın.');
            return;
        }

        Printer.newline();

        // Once ucuz yol: pencereyi kapatmadan ekrana getir. Tarayiciyi kapatip
        // yeniden acmak cf_clearance cerezini ve sayfa durumunu riske atiyor.
        Printer.spin('pencere ekrana getiriliyor...');
        if (await session.tokenGuard.surface()) {
            Printer.spinSuccess('tarayıcı ekrana getirildi.');
            Printer.newline();
            return;
        }

        Printer.spin('pencere konumlandırılamadı, tarayıcı yeniden açılıyor...');
        try {
            await session.session.browser.close();
        } catch (e) { /* ignore */ }

        try {
            const visibleBrowser = await createBrowser([
                '--disable-web-security',
                '--disable-features=IsolateOrigins,site-per-process',
            ], false);

            await visibleBrowser.goto('https://www.passo.com.tr');

            session.session.browser = visibleBrowser;
            session.session.api = new PassoApiClient(visibleBrowser);

            Printer.spinSuccess('tarayıcı ekrana getirildi.');
        } catch(e) {
            // Eski tarayici kapandi, yenisi acilamadi. Oturumu "bagli"
            // birakmak, kapali bir tarayiciya istek atmaya calismak demek.
            session.session.browser = null;
            session.session.api = null;
            session.session.connected = false;

            Printer.spinFail('tarayıcı açılamadı — bağlantı düşürüldü.');
            Printer.error(`${e.message}  →  "bağlan" ile yeniden bağlan.`);
        }
        Printer.newline();
    }
};
