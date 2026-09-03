const Printer = require('../Printer');
const TokenRefresher = require('../../core/TokenRefresher');
const chalk = require('chalk');

/**
 * Token/oturum makinesinin ham durumu.
 *
 * "durum" kullanıcı için özet verir; bu komut teşhis içindir: neyin
 * gözlemlendiğini ve tarifin neden yakalanamadığını olduğu gibi gösterir.
 * Sır basmaz — token değerleri değil, yalnızca uzunluk ve varlık bilgisi.
 */
module.exports = {
    name: 'tanı',
    aliases: ['tani', 'diag', 'diagnose'],
    description: 'token yenileme makinesinin ham teşhis çıktısı',
    usage: 'tanı [sıfırla|detay]',

    async execute(args, ctx) {
        const { session } = ctx;
        const guard = session.tokenGuard;
        const r = guard.refresher;

        // "tanı sıfırla" → defteri boşalt, sonra tarayıcıda elle bir işlem yap,
        // sonra tekrar "tanı". Böylece defterde SADECE o işlemin çağrıları olur.
        if (['sıfırla', 'sifirla', 'reset', 'temizle'].includes((args[0] || '').toLowerCase())) {
            r.seen = [];
            Printer.newline();
            Printer.success('gözlem defteri sıfırlandı.');
            Printer.info('şimdi tarayıcıda yapmak istediğin işlemi yap, sonra tekrar "tanı" yaz.');
            Printer.newline();
            return;
        }

        const detay = ['detay', 'detail', 'full', 'ayrıntı', 'ayrinti'].includes((args[0] || '').toLowerCase());

        await r.remember();

        const izle = (v) => v ? chalk.green(`var (${v.length} karakter)`) : chalk.red('YOK');
        const exp = guard.expiresAt();
        const left = guard.secondsLeft();

        Printer.newline();
        Printer.divider();
        Printer.raw(`  ${chalk.white.bold('TEŞHİS')}`);
        Printer.divider();

        Printer.keyValue([
            ['Sayfa', chalk.gray(r.pageUrl() || '—')],
            ['storage_token', izle(r.known.token)],
            ['storage_refresh_token', izle(r.known.refresh)],
            ['storage_expire_token_date', r.known.expire ? chalk.white(r.known.expire) : chalk.red('YOK')],
            ['Çözülen ömür', exp
                ? chalk.white(`${exp.format('DD.MM HH:mm:ss')} (${Math.floor(left / 60)} dk, kaynak: ${guard.expirySource()})`)
                : chalk.red('çözülemedi')],
            ['Tarif', r.hasRecipe()
                ? chalk.green(`${r.recipe.method} ${r.recipe.url}`)
                : chalk.red('yok')],
            ['Tarif skoru', r.hasRecipe() ? chalk.white(String(r.recipe.score)) : chalk.gray('—')],
            ['Yenileyebilir mi', guard.canRenew() ? chalk.green('EVET') : chalk.red('hayır')],
            ['Yenileme sayısı', chalk.white(String(guard.renewCount))],
            ['Hız sınırı', guard.renewAvailableIn() > 0
                ? chalk.yellow(`${guard.renewAvailableIn()} sn bekleniyor (${r.renewNotBefore.format('HH:mm:ss')})`)
                : chalk.green('serbest') + chalk.gray(r.rateLimitCount ? ` (${r.rateLimitCount} kez tosladı)` : '')],
            ['Belge onarımı', chalk.white(String(r.healCount))],
            ['Son hata', r.lastError ? chalk.yellow(r.lastError) : chalk.gray('—')],
        ]);

        // Refresh token DÖNÜYOR mu? 8 saatlik pusuda hayatta kalmanın cevabı
        // burada: dönüyorsa her yenilemede ömrü tazeleniyor demektir.
        if (r.refreshHistory.length) {
            Printer.newline();
            Printer.raw(`  ${chalk.white.bold('REFRESH TOKEN ROTASYONU')} ${chalk.gray(`(${r.refreshHistory.length} farklı değer)`)}`);
            for (const h of r.refreshHistory) {
                Printer.raw(`    ${chalk.gray(h.at)}  ${chalk.white(h.fp)}`);
            }
            Printer.raw(`    ${r.refreshHistory.length > 1
                ? chalk.green('→ dönüyor: her yenilemede yeni kimlik alınıyor')
                : chalk.yellow('→ henüz dönmedi: bir "yenile" daha çalıştır')}`);
        }

        // Yenileme reddedildiyse asıl bilgi sunucunun gövdesinde.
        if (r.lastFailure) {
            Printer.newline();
            Printer.raw(`  ${chalk.white.bold('SON YENİLEME REDDİ')} ${chalk.gray(`(HTTP ${r.lastFailure.status})`)}`);
            Printer.raw(`    ${chalk.yellow(r.lastFailure.body || '(gövde boş)')}`);
        }

        Printer.newline();
        Printer.raw(`  ${chalk.white.bold('GÖZLEM DEFTERİ')} ${chalk.gray(`(${r.seen.length} kayıt)`)}`);
        Printer.newline();

        if (!r.seen.length) {
            Printer.warning('hiçbir auth benzeri istek gözlemlenmedi.');
            Printer.info('bu, dinleyicinin sayfaya bağlanmadığı ya da SPA\'nın hiç istek atmadığı anlamına gelir.');
        } else {
            for (const k of r.seen) {
                const bayrak = [
                    k.token ? chalk.green('TOKEN DÖNDÜ') : null,
                    k.refreshInBody ? chalk.green('refresh içeriyor') : null,
                    k.body ? chalk.gray('gövdeli') : null,
                    k.tarif ? chalk.cyan(k.tarif) : null,
                    k.atlandi ? chalk.yellow('atlandı: ' + k.atlandi) : null,
                ].filter(Boolean).join(' · ');

                Printer.raw(`    ${chalk.gray(String(k.status).padEnd(4))} ${chalk.white(k.method.padEnd(5))} ${k.url}`);
                if (bayrak) Printer.raw(`         ${bayrak}`);

                // "tanı detay" → istek gövdesi ve yanıt örneği. Yeni bir akışı
                // (koltuk seçimi gibi) öğrenmek için alan adları şart.
                if (detay) {
                    if (k.reqBody)   Printer.raw(`         ${chalk.cyan('istek :')} ${chalk.gray(k.reqBody)}`);
                    if (k.resSample) Printer.raw(`         ${chalk.cyan('yanıt :')} ${chalk.gray(k.resSample)}`);
                }
            }
        }

        Printer.newline();
        Printer.info(`tarif dosyası: ${chalk.gray(TokenRefresher.RECIPE_FILE)}`);
        Printer.newline();
    },
};
