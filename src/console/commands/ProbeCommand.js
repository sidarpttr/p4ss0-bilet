const Printer = require('../Printer');
const chalk = require('chalk');

// Alan dolulugu incelenecek koltuk alanlari — addseattobasket'in istedikleri.
const KRITIK_ALANLAR = ['id', 'refSeatClassID', 'blockId', 'seatCategoryId', 'refSeatCategoryVariantID', 'isSold', 'isReserved'];

/**
 * Bir JSON nesnesinin seklini ozetler: hangi anahtar, ne tipte, ne kadar buyuk.
 * Bilinmeyen bir ucnoktanin ne dondurdugunu anlamanin en hizli yolu.
 * Degerleri basmaz — sadece sekil (govdeler megabaytlarca olabiliyor).
 */
function yaziShekli(node, girinti = '    ', derinlik = 0) {
    if (derinlik > 2 || node === null || typeof node !== 'object') return;

    for (const [k, v] of Object.entries(node)) {
        let ozet;
        if (Array.isArray(v)) {
            ozet = chalk.cyan(`dizi[${v.length}]`);
        } else if (v && typeof v === 'object') {
            ozet = chalk.yellow(`nesne{${Object.keys(v).length} anahtar}`);
        } else if (typeof v === 'string') {
            // JSON string olarak gomulmus veri olabilir (textPathList gibi)
            const gomulu = v.trim().startsWith('[') || v.trim().startsWith('{');
            ozet = chalk.gray(`metin(${v.length})`) + (gomulu ? chalk.magenta(' ← gömülü JSON') : '');
        } else {
            ozet = chalk.white(String(v));
        }

        Printer.raw(`${girinti}${chalk.gray(k.padEnd(24))} ${ozet}`);

        if (v && typeof v === 'object' && !Array.isArray(v)) {
            yaziShekli(v, girinti + '  ', derinlik + 1);
        } else if (Array.isArray(v) && v.length && typeof v[0] === 'object') {
            Printer.raw(`${girinti}  ${chalk.gray('[0]')} ${chalk.gray(JSON.stringify(v[0]).slice(0, 200))}`);
        }
    }
}

/**
 * Kroki-öncelikli akışın ölçümü.
 *
 * DevTools çok megabaytlık yanıtları önbellekten atıyor ("Request content was
 * evicted"), dolayısıyla getallseats'in şeklini oradan okumak güvenilmez.
 * Tarayıcı zaten bizde: çağrıyı kendimiz yapıp şekli, boyutu ve süreyi
 * ölçüyoruz. Cevaplanacak soru şu — koltuklar blok/kategori/sınıf bilgisini
 * taşıyor mu? Taşıyorsa tüm stadyumu tek çağrıda tarayabiliriz.
 */
module.exports = {
    name: 'keşif',
    aliases: ['kesif', 'probe'],
    description: 'kroki akışını ölçer: getallseats şekli, boyutu, süresi',
    usage: 'keşif [eventId]',

    async execute(args, ctx) {
        const { session } = ctx;
        const api = session.session.api;

        if (!session.session.connected || !api) {
            Printer.warning('önce "bağlan" komutunu kullan.');
            return;
        }

        const eventId = args[0] || session.options.EVENT_ID || session.lastEventId;
        if (!eventId) {
            Printer.warning('event id gerekli: "keşif 12737319" ya da önce "ayarla".');
            return;
        }

        const olc = (res) => ({
            ms: res.elapsedMs ?? 0,
            kb: Math.round(JSON.stringify(res.data || '').length / 1024),
        });

        Printer.newline();
        Printer.divider();
        Printer.raw(`  ${chalk.white.bold('KROKİ AKIŞI KEŞFİ')} ${chalk.gray('event ' + eventId)}`);
        Printer.divider();
        Printer.newline();

        // ── 1. Mekan şablonu ──
        Printer.spin('getvenuetemplate...');
        const vt = await api.getVenueTemplate(eventId);
        const vtOlcum = olc(vt);
        const templateId = vt.data?.value?.id || vt.data?.value?.venueTemplateId || vt.data?.value;

        if (!templateId || typeof templateId === 'object') {
            Printer.spinFail('venueTemplateId çözülemedi.');
            Printer.raw(`    ${chalk.gray(JSON.stringify(vt.data).slice(0, 400))}`);
            return;
        }
        Printer.spinSuccess(`venueTemplateId: ${chalk.cyan(templateId)} ${chalk.gray(`(${vtOlcum.ms}ms)`)}`);

        // Sablonun kimligi, hangi id'yi sectigimizi denetleyebilmek icin.
        // Kocaelispor'da value.id kombine sablonunu gosterip getallseats'i
        // 400'e dusurmustu; adi gormek bunu aninda ele veriyor.
        const sablonAdi = vt.data?.value?.name;
        if (sablonAdi) {
            const kombine = /kombine/i.test(sablonAdi);
            Printer.raw(`    ${chalk.gray('şablon:')} ${chalk[kombine ? 'yellow' : 'gray'](sablonAdi)}` +
                (kombine ? chalk.yellow('  ← kombine şablonu, maç krokisi olmayabilir') : ''));
        }

        // ── 2. Tüm koltuklar ──
        Printer.spin('getallseats... (çok megabayt olabilir)');
        const seats = await api.getAllSeats(eventId, templateId);
        const sOlcum = olc(seats);

        if (seats.status !== 200) {
            Printer.spinFail(`getallseats HTTP ${seats.status} — bu etkinlik kroki akışını desteklemiyor.`);
            Printer.newline();
            Printer.info('form akışlı etkinliklerde normal: kategori → blok → getseats yolu kullanılır.');
            Printer.newline();
            return;
        }

        const liste = seats.data?.value || seats.data?.valueList;

        // Envanter duz bir dizi degil: value.blockList[].seatViewList[] icinde
        // gomulu. Ilk sondam yuzeyde dizi arayip "envanter yok" demisti — vardi.
        const bloklarHam = seats.data?.value?.blockList;

        if (!Array.isArray(liste) && !Array.isArray(bloklarHam)) {
            Printer.spinFail(`getallseats beklenen şekilde değil — ${chalk.cyan(sOlcum.kb + ' KB')}, ${chalk.cyan(sOlcum.ms + ' ms')}`);
            Printer.newline();
            Printer.raw(`  ${chalk.white.bold('YANIT ŞEKLİ')}`);
            yaziShekli(seats.data);
            Printer.newline();
            return;
        }

        if (!Array.isArray(liste) && Array.isArray(bloklarHam)) {
            Printer.spinSuccess(
                `${chalk.cyan(bloklarHam.length)} blok · ${chalk.cyan(sOlcum.kb + ' KB')} · ${chalk.cyan(sOlcum.ms + ' ms')}`
            );

            // Koltuklari duzlestir; blok id'sini ebeveynden tasi (koltugun
            // kendi blockId alani 0 geliyor, Kocaelispor'da da oyleydi).
            const duz = [];
            for (const b of bloklarHam) {
                const bId = b.id || b.blockId;
                for (const s of (b.seatViewList || [])) duz.push({ ...s, __blockId: bId, __blockName: b.blockName });
            }

            const bos = duz.filter(s => !s.isSold && !s.isReserved);
            Printer.raw(`    ${chalk.cyan(duz.length)} koltuk · ${bos.length ? chalk.green(bos.length + ' BOŞ') : chalk.red('boş yok')}`);

            Printer.newline();
            Printer.raw(`  ${chalk.white.bold('ALAN DOLULUĞU')} ${chalk.gray('(ilk 500 koltukta sıfır olmayan oran)')}`);
            const ornek = duz.slice(0, 500);
            for (const alan of KRITIK_ALANLAR) {
                // Passo alan adlarinda buyuk/kucuk harf tutarsiz: getseats
                // "refSeatClassID" derken getallseats "refSeatClassId" diyor.
                // Tam esleme aramak alani YOK sanmama yol acti.
                const gercekAd = Object.keys(ornek[0] || {}).find(k => k.toLowerCase() === alan.toLowerCase());
                if (!gercekAd) {
                    Printer.raw(`    ${chalk.gray(alan.padEnd(26))} ${chalk.red('alan yok')}`);
                    continue;
                }
                const dolu = ornek.filter(s => s[gercekAd] !== 0 && s[gercekAd] !== null && s[gercekAd] !== undefined).length;
                const oran = Math.round((dolu / ornek.length) * 100);
                const renk = oran === 0 ? 'red' : (oran > 90 ? 'green' : 'yellow');
                const not = gercekAd !== alan ? chalk.gray(`  → gerçek ad: ${gercekAd}`) : '';
                Printer.raw(`    ${chalk.gray(alan.padEnd(26))} ${chalk[renk](oran + '%')}${not}`);
            }

            // ── Kroki "boş" diyor ama satın alinabilir mi? ──
            // getallseatstatus SPA'nin kullandigi yer gercegi. Krokideki
            // isSold:false ile burasi ayrisiyorsa, o koltuklar bize kapali.
            const blokIdleri = bloklarHam.map(b => b.id || b.blockId).filter(Boolean);
            if (blokIdleri.length) {
                Printer.newline();
                Printer.spin('getallseatstatus ile çapraz kontrol...');
                const st = await api.getAllSeatStatus(eventId, blokIdleri);
                const stOlcum = olc(st);
                const stListe = st.data?.valueList || st.data?.value;

                if (Array.isArray(stListe)) {
                    const durum = new Map(stListe.map(s => [s.id, s]));
                    const gercektenBos = bos.filter(s => {
                        const d = durum.get(s.id);
                        return d && !d.isSold && !d.isReserved;
                    });
                    const statustaYok = bos.filter(s => !durum.has(s.id)).length;

                    Printer.spinSuccess(
                        `${chalk.cyan(stListe.length)} durum kaydı · ${chalk.cyan(stOlcum.kb + ' KB')} · ${chalk.cyan(stOlcum.ms + ' ms')}`
                    );
                    Printer.raw(`    krokide boş           ${chalk.white(bos.length)}`);
                    Printer.raw(`    durum da boş diyor    ${gercektenBos.length ? chalk.green(gercektenBos.length) : chalk.red(0)}`);
                    Printer.raw(`    durum listesinde yok  ${chalk.yellow(statustaYok)}`);
                    if (gercektenBos.length) {
                        Printer.raw(`  ${chalk.white.bold('GERÇEKTEN BOŞ ÖRNEK')}`);
                        Printer.raw(`    ${chalk.gray(JSON.stringify(gercektenBos[0]).slice(0, 300))}`);
                    }
                } else {
                    Printer.spinFail(`getallseatstatus dizi döndürmedi (HTTP ${st.status}).`);
                }
            }

            Printer.newline();
            Printer.raw(`  ${chalk.white.bold('ÖRNEK KOLTUK')} ${chalk.gray('(blok ' + duz[0]?.__blockName + ')')}`);
            Printer.raw(`    ${chalk.gray(JSON.stringify(duz[0]).slice(0, 400))}`);
            if (bos.length) {
                Printer.raw(`  ${chalk.white.bold('ÖRNEK BOŞ KOLTUK')}`);
                Printer.raw(`    ${chalk.gray(JSON.stringify(bos[0]).slice(0, 400))}`);
            }

            Printer.newline();
            Printer.info(`kroki yolu: ${chalk.white(vtOlcum.ms + sOlcum.ms + ' ms')}, ${chalk.white(vtOlcum.kb + sOlcum.kb + ' KB')} — tek çağrıda tüm stadyum.`);
            Printer.newline();
            return;
        }

        Printer.spinSuccess(
            `${chalk.cyan(liste.length)} koltuk · ${chalk.cyan(sOlcum.kb + ' KB')} · ${chalk.cyan(sOlcum.ms + ' ms')}`
        );

        // ── 3. Alan doluluğu: asıl soru bu ──
        Printer.newline();
        Printer.raw(`  ${chalk.white.bold('ALAN DOLULUĞU')} ${chalk.gray('(ilk 500 koltukta sıfır/boş olmayan oran)')}`);

        const ornek = liste.slice(0, 500);
        for (const alan of KRITIK_ALANLAR) {
            const dolu = ornek.filter(s => s[alan] !== 0 && s[alan] !== null && s[alan] !== undefined).length;
            const oran = Math.round((dolu / ornek.length) * 100);
            const renk = oran === 0 ? 'red' : (oran > 90 ? 'green' : 'yellow');
            Printer.raw(`    ${chalk.gray(alan.padEnd(26))} ${chalk[renk](oran + '%')}`);
        }

        Printer.newline();
        Printer.raw(`  ${chalk.white.bold('ÖRNEK KOLTUK')}`);
        Printer.raw(`    ${chalk.gray(JSON.stringify(liste[0]))}`);

        // ── 4. Blok id'leri çıkarılabiliyor mu ──
        const bloklar = [...new Set(liste.map(s => s.blockId || s.refblockid).filter(Boolean))];
        Printer.newline();
        Printer.raw(`  ${chalk.white.bold('BLOK ÇIKARIMI')}`);
        Printer.raw(`    ${bloklar.length
            ? chalk.green(`${bloklar.length} blok id çıkarıldı: ${bloklar.slice(0, 8).join(', ')}...`)
            : chalk.red('koltuklardan blok id çıkarılamıyor — blok bazlı getseats şart')}`);

        // ── 5. Toplu durum ──
        if (bloklar.length) {
            Printer.newline();
            Printer.spin('getallseatstatus...');
            const st = await api.getAllSeatStatus(eventId, bloklar);
            const stOlcum = olc(st);
            const stListe = st.data?.valueList || st.data?.value;

            if (Array.isArray(stListe)) {
                const bos = stListe.filter(s => !s.isSold && !s.isReserved).length;
                Printer.spinSuccess(
                    `${chalk.cyan(stListe.length)} durum kaydı · ${chalk.cyan(stOlcum.kb + ' KB')} · ` +
                    `${chalk.cyan(stOlcum.ms + ' ms')} · ${bos > 0 ? chalk.green(bos + ' BOŞ') : chalk.red('boş yok')}`
                );
            } else {
                Printer.spinFail(`getallseatstatus dizi döndürmedi (HTTP ${st.status}).`);
            }

            Printer.newline();
            Printer.info(`kroki yolu toplam: ${chalk.white(vtOlcum.ms + sOlcum.ms + stOlcum.ms + ' ms')}, ` +
                `${chalk.white(vtOlcum.kb + sOlcum.kb + stOlcum.kb + ' KB')}`);
        }

        Printer.newline();
    },
};
