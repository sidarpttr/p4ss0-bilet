const Printer = require('../Printer');
const config = require('../../config');
const PassoApiClient = require('../../api/PassoApiClient');

module.exports = {
    name: 'yenile',
    aliases: ['refresh', 'token'],
    description: 'arka plandaki tarayıcıdan token bilgisini günceller',
    usage: 'yenile',

    async execute(args, ctx) {
        const { session } = ctx;

        if (!session.session.connected || !session.session.browser) {
            Printer.warning('aktif bir tarayıcı oturumu yok. önce "bağlan" komutunu kullanın.');
            return;
        }

        Printer.newline();
        Printer.spin('sayfa yenileniyor ve token okunuyor...');

        try {
            const browser = session.session.browser;
            
            // sayfayı yenile ki yeni token varsa localStorage'a yansısın
            await browser.page.reload({ waitUntil: 'networkidle2', timeout: 30000 }).catch(() => {});

            const token = await browser.page.evaluate(() => {
                const raw = localStorage.getItem('storage_token');
                if (!raw) return null;
                return raw.replace(/^"|"$/g, '').replace(/^Bearer\s+/i, '');
            });

            if (!token) {
                Printer.spinFail('token bulunamadı.');
                Printer.error('passo oturumun kapanmış olabilir. "tarayıcı" komutu ile ekrana alıp kontrol et.');
                return;
            }

            config.AUTH_TOKEN = token;
            
            Printer.spin('token doğrulanıyor...');
            const api = session.session.api || new PassoApiClient(browser);
            const res = await api.getUserInfo();
            const data = res.data?.value || res.data;

            if (data && data.userId) {
                session.session.userId = data.userId;
                session.session.basketId = data.basketId || session.session.basketId;
                Printer.spinSuccess(`token başarıyla güncellendi! (User ID: ${data.userId})`);
            } else {
                Printer.spinFail('yeni token geçersiz görünüyor.');
                Printer.warning('oturum düşmüş olabilir. "tarayıcı" komutu ile ekrana alıp manuel giriş yap.');
            }

        } catch (e) {
            Printer.spinFail('hata oluştu.');
            Printer.error(e.message);
        }
        Printer.newline();
    }
};
