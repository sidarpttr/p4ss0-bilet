const Printer = require('../Printer');
const { createBrowser } = require('./ConnectCommand');
const PassoApiClient = require('../../api/PassoApiClient');

module.exports = {
    name: 'tarayıcı',
    aliases: ['browser'],
    description: 'arkaplanda çalışan tarayıcıyı ekrana getirir',
    usage: 'tarayıcı',

    async execute(args, ctx) {
        const { session } = ctx;

        if (!session.session.connected || !session.session.browser) {
            Printer.warning('aktif bir tarayıcı oturumu yok. önce "bağlan" komutunu kullanın.');
            return;
        }

        Printer.newline();
        Printer.spin('gizli oturum kapatılıyor...');
        try {
            await session.session.browser.close();
        } catch (e) { /* ignore */ }
        Printer.spinSuccess('gizli oturum kapatıldı.');

        Printer.spin('görünür tarayıcı başlatılıyor...');
        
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
            Printer.spinFail('tarayıcı açılamadı.');
            Printer.error(e.message);
        }
        Printer.newline();
    }
};
