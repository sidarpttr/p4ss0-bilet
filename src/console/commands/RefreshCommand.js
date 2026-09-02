const Printer = require('../Printer');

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

        const guard = session.tokenGuard;

        Printer.newline();

        // önce ucuz yol: sayfa yenilemeden localStorage'ı oku
        Printer.spin('token okunuyor...');
        const swapped = await guard.hotSwap();
        let res = await guard.verify();

        // tutmadıysa sayfayı yenileyip SPA'nın token döndürmesini bekle
        if (!res.ok) {
            Printer.spin('token geçersiz, sayfa yenileniyor...');
            await guard.hardRefresh();
            res = await guard.verify();
        }

        if (res.ok) {
            const left = guard.secondsLeft();
            const suffix = left === null ? '' : ` — ${Math.floor(left / 60)} dk ömür kaldı`;
            Printer.spinSuccess(
                `token ${swapped || guard.swapCount ? 'güncellendi' : 'zaten geçerli'} ` +
                `(User ID: ${res.data.userId})${suffix}`
            );
        } else {
            Printer.spinFail(`token doğrulanamadı (HTTP ${res.status}).`);
            Printer.error('passo oturumun kapanmış olabilir. "tarayıcı" komutu ile ekrana alıp giriş yap.');
        }

        Printer.newline();
    }
};
