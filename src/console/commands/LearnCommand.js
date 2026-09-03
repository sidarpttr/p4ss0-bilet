const Printer = require('../Printer');
const TimeUtils = require('../../utils/TimeUtils');
const chalk = require('chalk');

// Denemenin yapılacağı anlar (tokenin ölmesine kalan saniye).
// İki atış: SPA'lar bazen ömür bitmeden proaktif yeniler, bazen sadece
// gerçekten öldüğünde. İkisini de deniyoruz.
// Sunucuya "bu token hâlâ geçerli mi" diye sorma sıklığı (sn).
const PROBE_SEC = 60;

module.exports = {
    name: 'öğren',
    aliases: ['ogren', 'learn'],
    description: 'passo\'nun refresh çağrısını yakalayıp kalıcı olarak öğrenir',
    usage: 'öğren [şimdi]',

    async execute(args, ctx) {
        const { session } = ctx;
        const guard = session.tokenGuard;

        if (!session.session.connected || !session.session.browser) {
            Printer.warning('aktif oturum yok. önce "bağlan" komutunu kullan.');
            return;
        }

        await guard.refresher.remember();
        guard.refresher.seen = [];        // teşhis defteri bu denemeye ait olsun

        if (guard.canRenew()) {
            Printer.newline();
            Printer.successBox(
                `  Refresh tarifi zaten öğrenilmiş.\n` +
                `  Yakalandığı tarih: ${chalk.white(guard.refresher.capturedAt?.slice(0, 16).replace('T', ' ') || '—')}\n` +
                `  Bot tokeni kendi yenileyebiliyor — pusuya güvenle çıkabilirsin.`,
                'ZATEN HAZIR'
            );
            Printer.newline();
            return;
        }

        if (!guard.refreshTokenInfo().present) {
            Printer.newline();
            Printer.errorBox(
                `  localStorage'da refresh token yok.\n` +
                `  Passo bu oturuma refresh vermemiş — "bağlan" ile yeniden giriş yap.`,
                '✖ REFRESH TOKEN YOK'
            );
            Printer.newline();
            return;
        }

        const force = ['şimdi', 'simdi', 'now', 'zorla'].includes((args[0] || '').toLowerCase());

        // ── Tek atış: kullanıcı beklemek istemiyor ──
        if (force) {
            Printer.newline();
            Printer.spin('sayfa yenileniyor, refresh çağrısı bekleniyor...');
            const r = await guard.learnIfNeeded({ freshnessSec: Infinity });
            return report(guard, r.learned);
        }

        const left = guard.secondsLeft();

        // Ömür hiçbir kaynaktan okunamıyorsa beklemenin anlamı yok, hemen dene.
        if (left === null) {
            Printer.newline();
            Printer.info(
                'token ömrü okunamıyor — ne JWT ne de storage_expire_token_date. ' +
                'doğrudan deneniyor.'
            );
            Printer.spin('sayfa yenileniyor...');
            const r = await guard.learnIfNeeded({ freshnessSec: Infinity });
            return report(guard, r.learned);
        }

        // ── Beklemeli mod: SUNUCUNUN gerçeğine göre ──
        //
        // storage_expire_token_date SUNUCUNUN sözü değil, istemci tarafı bir
        // ipucu. Ölçtük: o tarih geçtikten sonra da kimlikli çağrılar 200
        // dönüyor. Yani tarihi bekleyip sayfa yenilemek boşuna — Passo 401
        // almadığı sürece yenileme yapmıyor.
        //
        // Doğru tetikleyici: tokenin SUNUCU tarafından reddedildiği an.
        Printer.newline();
        Printer.warningBox(
            `  Token istemci tarafında ${chalk.white.bold(fmt(Math.max(0, left)))} sonra bitiyor,\n` +
            `  ama Passo o tarihten sonra da tokeni kabul edebiliyor.\n\n` +
            `  Bu yüzden tarihi değil, ${chalk.white('sunucunun reddettiği anı')} bekliyorum:\n` +
            `  ${PROBE_SEC} saniyede bir "bu token hâlâ geçerli mi" diye soracağım.\n` +
            `  Red geldiği anda giriş korumalı sayfaya gidip yenilemeyi yakalayacağım.\n\n` +
            `  ${chalk.gray('Bu bir süre alabilir. Ctrl+C güvenli — oturuma zarar vermez.')}`,
            '⏳ ÖĞRENME BEKLEMESİ'
        );
        Printer.newline();

        const basladi = TimeUtils.now();
        let ipucuDenendi = false;

        while (true) {
            // beat(): localStorage'ı da tazeliyor — SPA arada sessizce yeni bir
            // token yazdıysa yakalayalım, sadece verify() bunu kaçırırdı.
            const res = await guard.beat();

            // Sunucu reddetti: aradığımız an bu.
            if (!res.ok) {
                Printer.countdownClear();
                Printer.spin(`sunucu tokeni reddetti (HTTP ${res.status}) — yenileme yakalanıyor...`);
                await guard.learnIfNeeded({ freshnessSec: Infinity, cooldown: false });
                return report(guard, guard.canRenew());
            }

            // SPA arada kendi yenilemesini yapmış olabilir.
            if (guard.canRenew()) {
                Printer.countdownClear();
                return report(guard, true);
            }

            // İstemci tarihi geçtiğinde bir kez bedava atış: bazı SPA'lar
            // sunucu reddini beklemeden, kendi ipucuna bakıp yeniliyor.
            const kalan = guard.secondsLeft();
            if (!ipucuDenendi && kalan !== null && kalan <= 0) {
                ipucuDenendi = true;
                Printer.countdownClear();
                Printer.spin('istemci tarihi geçti — bir deneme yapılıyor...');
                await guard.learnIfNeeded({ freshnessSec: Infinity, cooldown: false });
                if (guard.canRenew()) return report(guard, true);
                Printer.spinFail('istemci tarihine dayalı deneme tutmadı; sunucu reddi bekleniyor.');
            }

            const gecen = TimeUtils.now().diff(basladi, 'seconds');
            Printer.countdown(
                `token hâlâ geçerli (${fmt(gecen)} geçti, istemci tarihi ${kalan > 0 ? fmt(kalan) : 'geçti'})`,
                PROBE_SEC
            );
            await TimeUtils.delay(PROBE_SEC * 1000);
        }
    },
};

function fmt(sec) {
    if (sec < 60) return `${Math.max(0, Math.floor(sec))} sn`;
    const dk = Math.floor(sec / 60);
    return dk < 60 ? `${dk} dk` : `${Math.floor(dk / 60)} sa ${dk % 60} dk`;
}

function report(guard, learned) {
    Printer.newline();

    if (learned) {
        const left = guard.secondsLeft();
        Printer.spinSuccess('refresh çağrısı yakalandı.');
        Printer.successBox(
            `  Tarif ${chalk.white('data/refresh_recipe.json')} dosyasına yazıldı.\n` +
            `  Bot artık tokeni kendi üretiyor — pusu ne kadar uzun sürerse sürsün\n` +
            `  oturum ${chalk.white('kendi kendine')} taze kalacak.` +
            (left !== null ? `\n  Güncel ömür: ${chalk.white(fmt(left))}` : ''),
            '✔ ÖĞRENİLDİ'
        );
    } else {
        Printer.spinFail('refresh çağrısı yakalanamadı.');

        const hata = guard.refresher.lastError || '';
        const url = guard.pageUrl();
        const opak = /storage|SecurityError|Access is denied/i.test(hata);
        const kalan = guard.secondsLeft();

        // Hata YOKSA ve token hâlâ diriyse: bu bir arıza değil. Passo'nun
        // yenileme yapması için hiçbir sebep yoktu, yakalanacak çağrı da yok.
        if (!hata && kalan !== null && kalan > 120) {
            Printer.warningBox(
                `  Token hâlâ ${chalk.white(fmt(kalan))} geçerli — Passo'nun yenileme\n` +
                `  yapması için bir sebep yoktu, yakalanacak çağrı oluşmadı.\n\n` +
                `  ${chalk.cyan('öğren')} komutunu ${chalk.white('şimdi')} argümanı olmadan çalıştır:\n` +
                `  ömrün sonuna kadar bekleyip doğru anda yakalar.`,
                '⏳ HENÜZ ERKEN'
            );
            Printer.newline();
            return;
        }

        Printer.errorBox(
            (opak
                // Bu bir oturum sorunu DEĞİL: belge localStorage veremiyor.
                // Kullanıcıyı gereksiz yere yeniden girişe yollamayalım.
                ? `  Tarayıcı sayfası localStorage veremiyor.\n` +
                  `  Sayfa: ${chalk.white(url || 'bilinmiyor')}\n\n` +
                  `  Bu genelde sayfanın about:blank ya da hata sayfasında\n` +
                  `  kalmasından olur — oturumun düştüğü anlamına gelmez.\n` +
                  `  Bot siteye geri dönmeyi denedi ama olmadı.\n` +
                  `  ${chalk.cyan('tarayıcı')} ile pencereyi öne al, passo.com.tr açık mı bak.`
                : `  Passo bu oturumda refresh çağrısı yapmadı.\n` +
                  (hata ? `  Sebebi: ${chalk.white(hata)}\n` : '') +
                  `  Sayfa: ${chalk.gray(url || 'bilinmiyor')}\n\n` +
                  `  Muhtemel neden: oturum tamamen düşmüş olabilir.\n` +
                  `  ${chalk.cyan('bağlan')} ile yeniden giriş yapıp tekrar dene.`),
            '✖ ÖĞRENİLEMEDİ'
        );

        // Teşhis defteri: bir sonraki adımı tahmine değil veriye dayandıralım.
        const seen = guard.refresher.seen;
        if (seen.length) {
            Printer.newline();
            Printer.info('bu sırada gözlemlenen auth benzeri istekler:');
            for (const r of seen.slice(-12)) {
                Printer.raw(`    ${chalk.gray(String(r.status).padEnd(4))} ${chalk.white(r.method.padEnd(5))} ${r.url}`);
            }
        } else {
            Printer.newline();
            Printer.info('hiçbir auth benzeri istek gözlemlenmedi — SPA tokeni hiç kullanmadı.');
        }
    }

    Printer.newline();
}
