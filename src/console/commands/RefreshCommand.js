const Printer = require('../Printer');
const chalk = require('chalk');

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
        let renewed = false;

        // tarif öğrenilmişse tokeni gerçekten YENİLE (~200ms).
        // localStorage okumaktan farkı: yeni bir ömür satın alıyoruz.
        if (guard.canRenew()) {
            Printer.spin('refresh token ile yeni token alınıyor...');
            const r = await guard.renew();
            if (r.ok) {
                renewed = true;
                res = await guard.verify();
            } else {
                Printer.warning(`yenileme başarısız: ${r.error}`);
                // Sunucunun gerekçesi tek teşhis kaynağı — yutma.
                if (r.body) Printer.raw(`      ${chalk.yellow(r.body)}`);
            }
        }

        // Tarif yok ya da yenileme tutmadı: sayfayı yenile. Bu, SPA'nın kendi
        // refresh çağrısını tetikler — dinleyici o çağrıyı yakalayıp tarifi
        // kalıcı olarak öğrenir, bir dahakine sayfa yenilemeye gerek kalmaz.
        if (!res.ok || !guard.canRenew()) {
            Printer.spin('sayfa yenileniyor (refresh çağrısı öğreniliyor)...');
            await guard.hardRefresh();
            res = await guard.verify();
            await guard.refresher.remember();
        }

        if (res.ok) {
            const left = guard.secondsLeft();
            const suffix = left === null ? '' : ` — ${Math.floor(left / 60)} dk ömür kaldı`;
            const what = renewed ? 'yenilendi' : (swapped || guard.swapCount ? 'güncellendi' : 'zaten geçerli');
            Printer.spinSuccess(`token ${what} (User ID: ${res.data.userId})${suffix}`);

            if (guard.canRenew()) {
                Printer.info('refresh tarifi hazır — bot artık tokeni kendi yenileyebiliyor.');
            } else {
                Printer.warning(
                    'refresh çağrısı hâlâ yakalanamadı. token ölmeye yakınken ' +
                    '"yenile" komutunu tekrar dene (SPA ancak o zaman yeniliyor).'
                );
            }
        } else {
            Printer.spinFail(`token doğrulanamadı (HTTP ${res.status}).`);
            Printer.error('passo oturumun kapanmış olabilir. "tarayıcı" komutu ile ekrana alıp giriş yap.');
        }

        Printer.newline();
    }
};
