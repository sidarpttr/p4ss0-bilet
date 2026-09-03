const fs = require('fs');
const path = require('path');
const Printer = require('../Printer');
const TimeUtils = require('../../utils/TimeUtils');
const TokenRefresher = require('../../core/TokenRefresher');
const chalk = require('chalk');

const LOG_FILE = path.join(__dirname, '../../../data', 'dayanim.log');

const DEFAULT_HOURS = 8;
// Gerçek pusuda token ~19 dakika yaşıyor ve son 4 dakikasında yenileniyor,
// yani pratikte ~15 dakikada bir. Varsayılan bunu birebir taklit etsin —
// daha sık yenilemek testi gerçekçi olmayan bir hız sınırına sokabilir.
const DEFAULT_INTERVAL_MIN = 15;

/**
 * Oturumun gerçekten kaç saat ayakta kaldığını ÖLÇER.
 *
 * Refresh token opak bir GUID — ömrü dışarıdan okunamıyor. Tek dürüst cevap
 * ölçmek: pusudaki döngünün aynısını hızlandırılmış biçimde koşup nerede
 * kırıldığını görmek. Sabah log dosyası ya "8 saat, 96 yenileme, sağlam" der
 * ya da tam olarak hangi saatte ve hangi hatayla düştüğünü söyler.
 *
 * Bu aynı zamanda pusunun provası: aynı renew() yolunu, aynı nabzı kullanır.
 */
module.exports = {
    name: 'dayan',
    aliases: ['dayanim', 'soak', 'endurance'],
    description: 'oturumun kaç saat ayakta kaldığını ölçer (gece boyu koşar)',
    usage: 'dayan [saat] [aralık_dk]',

    async execute(args, ctx) {
        const { session } = ctx;
        const guard = session.tokenGuard;

        if (!session.session.connected) {
            Printer.warning('önce "bağlan" komutunu kullan.');
            return;
        }

        const hours = Math.max(0.1, parseFloat(args[0]) || DEFAULT_HOURS);
        const intervalMin = Math.max(1, parseInt(args[1], 10) || DEFAULT_INTERVAL_MIN);
        const bitis = TimeUtils.now().add(hours * 3600, 'seconds');

        await guard.refresher.remember();

        if (!guard.canRenew()) {
            Printer.warningBox(
                `  Refresh tarifi yok — test yenileme yolunu ölçemez.\n` +
                `  Yine de oturumun kendiliğinden ne kadar yaşadığını ölçer.`,
                '⚠ TARİF YOK'
            );
        }

        Printer.newline();
        Printer.warningBox(
            `  Süre:    ${chalk.white.bold(hours + ' saat')}\n` +
            `  Aralık:  ${chalk.white(intervalMin + ' dakika')} (yaklaşık ${Math.floor(hours * 60 / intervalMin)} yenileme)\n` +
            `  Log:     ${chalk.gray(LOG_FILE)}\n\n` +
            `  Bu, pusunun provası: aynı renew() yolunu kullanıyor.\n` +
            `  Bilgisayarı uyutma. Ctrl+C ile güvenle durdurabilirsin.`,
            '⏱ DAYANIM TESTİ'
        );
        Printer.newline();

        const basladi = TimeUtils.now();
        let tur = 0, basarili = 0, hata = null;

        const yaz = (satir) => {
            try {
                fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
                fs.appendFileSync(LOG_FILE, satir + '\n', 'utf-8');
            } catch (e) { /* log yazamamak testi durdurmasın */ }
        };

        yaz(`\n=== dayanım testi başladı ${basladi.format('DD.MM.YYYY HH:mm:ss')} — ${hours}sa / ${intervalMin}dk ===`);

        while (TimeUtils.now().isBefore(bitis)) {
            tur++;
            const t = TimeUtils.now();

            // Pusudaki nabzın AYNISI — fazlası değil. beat() zaten gerekiyorsa
            // yeniliyor; üstüne bir renew() daha çağırmak arka arkaya iki
            // yenileme demekti ve doğrudan hız sınırına tosluyordu.
            const beat = await guard.beat();
            const exp = guard.expiresAt();

            // Hız sınırı bir kırılma değil, beklenen bir kural.
            const sinir = guard.renewAvailableIn();
            const durum = beat.ok ? 'OK' : 'HATA';
            if (beat.ok) basarili++;

            const satir = `${t.format('HH:mm:ss')}  tur=${tur}  ${durum}` +
                `  yenilendi=${beat.renewed ? 'evet' : 'gerekmedi'}` +
                `  oturum=${beat.ok ? 'ok' : 'HTTP ' + beat.status}` +
                `  ömür=${exp ? exp.format('HH:mm:ss') : 'okunamadı'}` +
                `  rotasyon=${guard.refresher.refreshHistory.length}` +
                `  hızsınırı=${sinir > 0 ? sinir + 'sn' : 'yok'}`;
            yaz(satir);

            if (durum === 'HATA') {
                hata = { tur, at: t, renew: guard.lastRenewError, beat: beat.status };
                Printer.countdownClear();
                Printer.error(`tur ${tur} — ${t.format('HH:mm:ss')} — oturum kırıldı.`);
                yaz(`>>> KIRILDI: ${basladi.from(t, true)} sonra, ${tur}. turda`);
                break;
            }

            Printer.countdownClear();
            Printer.info(
                `tur ${chalk.white(tur)} ✔  ${chalk.gray(t.format('HH:mm:ss'))}  ` +
                `${chalk.gray('geçen:')} ${basladi.from(t, true)}  ` +
                `${chalk.gray('yenilendi:')} ${beat.renewed ? 'evet' : 'gerekmedi'}  ` +
                `${chalk.gray('rotasyon:')} ${guard.refresher.refreshHistory.length}`
            );

            // Aralık boyunca bekle (geri sayımla)
            const sonraki = TimeUtils.now().add(intervalMin * 60, 'seconds');
            while (TimeUtils.now().isBefore(sonraki) && TimeUtils.now().isBefore(bitis)) {
                Printer.countdown('sonraki tur', sonraki.diff(TimeUtils.now(), 'seconds'));
                await TimeUtils.delay(1000);
            }
        }

        Printer.countdownClear();
        const gecen = basladi.from(TimeUtils.now(), true);
        Printer.newline();

        if (hata) {
            Printer.errorBox(
                `  Oturum ${chalk.white.bold(gecen)} sonra kırıldı (tur ${hata.tur}).\n` +
                `  Yenileme: ${chalk.white(hata.renew || '—')}\n` +
                `  Oturum:   ${chalk.white('HTTP ' + hata.beat)}\n\n` +
                `  Bu süreden UZUN pusularda sabah yeniden giriş gerekir.\n` +
                `  Log: ${chalk.gray(LOG_FILE)}`,
                '✖ DAYANIM SINIRI BULUNDU'
            );
        } else {
            Printer.successBox(
                `  Oturum ${chalk.white.bold(gecen)} boyunca ayakta kaldı.\n` +
                `  ${chalk.white(basarili)} başarılı yenileme, ` +
                `${chalk.white(guard.refresher.refreshHistory.length)} kez rotasyon.\n\n` +
                `  Bu süreye kadar olan pusular güvenli.\n` +
                `  Log: ${chalk.gray(LOG_FILE)}`,
                '✔ DAYANIM DOĞRULANDI'
            );
        }

        yaz(`=== bitti: ${gecen}, ${basarili}/${tur} başarılı ===`);
        Printer.newline();
    },
};
