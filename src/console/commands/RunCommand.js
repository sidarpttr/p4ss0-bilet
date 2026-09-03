const Printer = require('../Printer');
const TimeUtils = require('../../utils/TimeUtils');
const chalk = require('chalk');
const { createBrowser } = require('./ConnectCommand');
const PassoApiClient = require('../../api/PassoApiClient');
const { isSuccess, errorMessage } = PassoApiClient;
const SeatFinder = require('../../core/SeatFinder');

module.exports = {
    name: 'başlat',
    aliases: ['baslat', 'run', 'exploit'],
    description: 'bilet düşürme botunu başlat',
    usage: 'başlat [kroki]',

    async execute(args, ctx) {
        const { session } = ctx;

        const missing = session.getMissingRequired();
        if (missing.length > 0) {
            Printer.errorBox(
                `  Eksik: ${chalk.white(missing.join(', '))}\n` +
                `  Kullanım: ${chalk.cyan('ayarla')} komutu ile ayarla.`,
                '✖ EKSİK DEĞİŞKENLER'
            );
            return;
        }

        if (!session.session.connected) {
            Printer.errorBox(
                `  Önce ${chalk.cyan('bağlan')} komutuyla passo hesabına bağlan.`,
                '✖ BAĞLANTI GEREKLİ'
            );
            return;
        }

        const krokiZorla = ['kroki', 'map', 'harita'].includes((args[0] || '').toLowerCase());

        const teamName = session.options.TEAM;
        const eventIdOpt = session.options.EVENT_ID;
        const targetMoment = TimeUtils.parseDate(session.options.TARGET_TIME);

        if (!targetMoment.isValid()) {
            Printer.error('geçersiz tarih formatı. örnek: 17.05.2026 10:00:00');
            return;
        }

        const api = session.session.api;
        const browser = session.session.browser;
        const guard = session.tokenGuard;
        let success = false;
        const TOTAL_STEPS = 5;

        // bekleme sirasinda token nabzi (sn)
        const HEARTBEAT_SEC = 120;

        // 1sn'lik uyku bu kadar surdiyse makine askiya alinmis demektir.
        const SUSPEND_DRIFT_SEC = 90;

        // Gece boyu suren pusu: bu sureden uzunsa kullaniciyi uyarmaya deger.
        const LONG_AMBUSH_SEC = 2 * 3600;

        // Passo yenilemeyi ~5 dakikada bire siniriyor. Satis aninda token olur
        // ve son 5 dakikada yenileme yapmissak KILITLI kaliriz — pusunun en
        // kotu senaryosu. Cozum: hedeften 7 dakika once BILEREK bir kez yenile
        // (token ~19 dakika yasiyor, yani T+12'ye kadar rahat yeter) ve o andan
        // sonra yenilemeye hic dokunma. Boylece sicak dongude sinir hic devreye
        // girmez.
        const PRE_WARMUP_RENEW_SEC = 420;

        // 401/403 anlarinda sicak token degisimi. maliyeti ~10ms, sayfa yenilenmez.
        const AUTH_FAIL = [401, 403];
        let authStrikes = 0;
        let cfStrikes = 0;

        // Cloudflare bot challenge'i da 403 donuyor ama govdesi HTML.
        // Bunu token olumu sanip "giris yap" demek kullaniciyi yanlis yone iter.
        const isCloudflareWall = (res) =>
            typeof res.data === 'string' &&
            /<html|cf-browser-verification|challenge-platform|Just a moment/i.test(res.data);

        // Konsol "başlat" boyunca bloke (readline kapali) — kullanici komut
        // YAZAMAZ. Tek uygulanabilir kurtarma: pencereyi ekrana getirmek.
        let surfaced = false;
        const callForLogin = async (headline) => {
            if (!surfaced) surfaced = await guard.surface();
            Printer.spinStop();
            Printer.raw('\x07');
            Printer.errorBox(
                `  ${headline}\n` +
                (surfaced
                    ? `  Tarayıcı penceresi ekrana getirildi — ORADAN giriş yap.\n`
                    : `  Tarayıcı penceresi açılamadı, manuel olarak öne al.\n`) +
                `  Bot atmayı bırakmıyor; giriş yapar yapmaz tokeni otomatik yakalar.`,
                '✖ OTURUM MÜDAHALESİ GEREKLİ'
            );
        };

        const handleAuth = async (res) => {
            if (!res || !AUTH_FAIL.includes(res.status)) return false;

            if (isCloudflareWall(res)) {
                cfStrikes++;
                Printer.spin(`cloudflare duvarı (${cfStrikes}). token sorunu değil, bekleniyor...`);
                await TimeUtils.delay(600);
                if (cfStrikes === 5 || cfStrikes % 25 === 0) {
                    await callForLogin('Cloudflare doğrulama istiyor.');
                }
                return true;
            }

            const swapped = await guard.hotSwap({ force: true });
            if (swapped) {
                authStrikes = 0;
                Printer.spin(`token tazelendi (#${guard.swapCount}), yeni token ile tekrar atılıyor...`);
                // Token gercekten donuyorsa bile API'yi sinirsiz hizda dovmeyelim.
                await TimeUtils.delay(50);
            } else if (guard.canRenew()) {
                // localStorage'da yeni token yok — kimse yenilemiyor demektir.
                // Bekleyip umut etmek yerine tokeni burada URETIYORUZ (~200ms).
                Printer.spin('token reddedildi, refresh token ile yenileniyor...');
                const r = await guard.renew();
                if (r.ok) {
                    authStrikes = 0;
                    Printer.spin(`token yenilendi (#${guard.renewCount}), tekrar atılıyor...`);
                    await TimeUtils.delay(50);
                } else {
                    authStrikes++;
                    Printer.spin(`yenileme başarısız (${r.error}); tekrar deneniyor...`);
                    await TimeUtils.delay(400);
                    if (authStrikes === 5 || authStrikes % 25 === 0) {
                        await callForLogin('Refresh token da kabul edilmedi.');
                    }
                }
            } else {
                authStrikes++;
                const why = guard.lastReadError
                    ? `tarayıcı yanıt vermiyor (${guard.lastReadError})`
                    : 'localStorage\'da yeni token yok';
                Printer.spin(`HTTP ${res.status} — token reddedildi (${authStrikes}); ${why}...`);
                await TimeUtils.delay(400);
                if (authStrikes === 5 || authStrikes % 25 === 0) {
                    await callForLogin('Passo oturumu düşmüş görünüyor.');
                    Printer.spin('tekrar deneniyor...');
                }
            }
            return true;
        };

        try {
            // ── MİSYON BRİFİNG ──
            Printer.newline();
            Printer.divider('red');
            Printer.raw(`  ${chalk.red.bold('🎯  MİSYON BAŞLATILIYOR')}`);
            Printer.divider('red');
            Printer.newline();

            Printer.keyValue([
                ['Hedef', eventIdOpt ? chalk.white.bold(`Event #${eventIdOpt}`) : chalk.white.bold(teamName)],
                ['Zaman', chalk.white.bold(targetMoment.format('DD.MM.YYYY HH:mm:ss'))],
                ['Bilet', chalk.white.bold(session.options.SEAT_COUNT + ' adet')],
            ]);

            const tokenExp = guard.expiresAt();
            const survives = guard.survivesUntil(targetMoment);
            Printer.keyValue([
                ['Token', tokenExp
                    ? chalk[survives ? 'white' : 'red'].bold(tokenExp.format('DD.MM.YYYY HH:mm:ss') + ' sonuna kadar')
                    : chalk.gray('ömrü okunamadı (JWT değil)')],
            ]);

            if (survives === false) {
                Printer.newline();

                if (guard.canRenew()) {
                    // Ömür yetmiyorsa uyarıp geçmenin anlamı yok — şimdi yenile.
                    // Yenileme bekleme boyunca da HEARTBEAT'te tekrarlanacak.
                    Printer.spin('token hedefe yetmiyor, şimdiden yenileniyor...');
                    const r = await guard.ensureSurvives(targetMoment);
                    if (r.ok) {
                        const exp = guard.expiresAt();
                        Printer.spinSuccess(`token yenilendi — yeni ömür: ${exp ? exp.format('HH:mm:ss') : 'bilinmiyor'}`);
                    } else {
                        Printer.spinFail(`yenileme başarısız: ${r.error}`);
                    }
                }

                if (guard.survivesUntil(targetMoment) === false) {
                    // Passo'nun tokeni ~19 dakika yaşıyor: 17 dakikadan uzun HER
                    // pusuda bu durum normaldir. Yenileme çalışıyorken alarm
                    // basmak, gerçek uyarıları da değersizleştirir.
                    if (guard.canRenew()) {
                        Printer.info(
                            `token hedeften önce bitiyor ama bu normal — ` +
                            `${chalk.white('yenileme aktif')}, bot ${HEARTBEAT_SEC}sn'de bir tazeleyecek.`
                        );
                    } else {
                        Printer.warningBox(
                            `  Token hedef saatten ÖNCE ölüyor ve bot tokeni\n` +
                            `  kendi üretemiyor — refresh tarifi yok.\n\n` +
                            `  Çıkıp bir kez ${chalk.cyan('yenile')} çalıştır, sonra tekrar başlat.\n` +
                            `  Tarayıcıyı kapatma ve girişli kal.`,
                            '⚠ TOKEN HEDEFTEN ÖNCE ÖLÜYOR'
                        );
                    }
                }
            }

            // ── UZUN PUSU RAPORU ──
            // Kullanıcı uyuyacaksa, sabaha ne olacağını ŞİMDİ bilmeli:
            // 04:00'te ekrana düşen uyarıyı kimse görmüyor.
            const ambushSec = targetMoment.diff(TimeUtils.now(), 'seconds');

            if (ambushSec > LONG_AMBUSH_SEC) {
                await guard.refresher.remember();
                const rt = guard.refreshTokenInfo();
                const saat = (ambushSec / 3600).toFixed(1);

                const satirlar = [];

                if (guard.canRenew()) {
                    satirlar.push(`  ${chalk.green('✔')} Yenileme aktif — access token ${HEARTBEAT_SEC}sn'de bir gençleştirilecek.`);
                } else {
                    satirlar.push(`  ${chalk.yellow('!')} Refresh tarifi yok. Bot, token ölmeye yaklaşınca sayfayı`);
                    satirlar.push(`    yenileyip tarifi kendi öğrenmeye çalışacak (genelde tutar).`);
                    satirlar.push(`    Garanti istiyorsan çıkıp bir kez ${chalk.cyan('yenile')} çalıştır.`);
                }

                if (!rt.present) {
                    satirlar.push(`  ${chalk.red('✖')} localStorage'da refresh token YOK — token ölünce kurtarma şansı sıfır.`);
                } else if (rt.opaque) {
                    satirlar.push(`  ${chalk.gray('•')} Refresh token opak, ömrü okunamıyor. Passo kayan süre`);
                    satirlar.push(`    kullanıyorsa düzenli yenileme onu da diri tutar.`);
                } else if (rt.secondsLeft < ambushSec) {
                    satirlar.push(`  ${chalk.red('✖')} Refresh token da hedeften ÖNCE ölüyor (${rt.expiresAt.format('DD.MM HH:mm')}).`);
                    satirlar.push(`    Rotasyon yoksa sabah yeniden giriş yapman gerekir.`);
                } else {
                    satirlar.push(`  ${chalk.green('✔')} Refresh token hedefi aşıyor (${rt.expiresAt.format('DD.MM HH:mm')}).`);
                }

                satirlar.push(`  ${chalk.gray('•')} Makine uyursa nabız durur. Uykuyu kapat:`);
                satirlar.push(`    ${chalk.cyan('systemd-inhibit --what=sleep:idle --why=passo npm run konsol')}`);

                Printer.newline();
                Printer.warningBox(
                    `  Pusu süresi: ${chalk.white.bold(saat + ' saat')}\n\n` + satirlar.join('\n'),
                    '⚠ UZUN PUSU'
                );
            }

            Printer.newline();
            Printer.divider();

            // ── BEKLEME MODU ──
            const warmupTime = targetMoment.clone().subtract(1, 'minutes');
            const now = TimeUtils.now();

            if (now.isBefore(warmupTime)) {
                const waitSec = warmupTime.diff(now, 'seconds');
                Printer.newline();
                Printer.info(`satışa ${chalk.white.bold(waitSec + 's')} var. bekleme moduna geçildi...`);
                
                let nextBeat = TimeUtils.now().add(HEARTBEAT_SEC, 'seconds');
                let lastTick = TimeUtils.now();
                let sonYenilemeYapildi = false;   // hedef öncesi bilerek yapılan tek yenileme

                while (TimeUtils.now().isBefore(warmupTime)) {
                    const remaining = warmupTime.diff(TimeUtils.now(), 'seconds');
                    Printer.countdown('warm-up\'a kalan', remaining);
                    await TimeUtils.delay(1000);

                    // ── UYKU/SUSPEND TESPİTİ ──
                    // 1sn'lik bekleme dakikalarca sürdüyse makine uyumuştur.
                    // O sırada nabız atmadı; oturum büyük ihtimalle bayat.
                    // Sırayı beklemeden hemen tam kontrole giriyoruz.
                    const drift = TimeUtils.now().diff(lastTick, 'seconds');
                    lastTick = TimeUtils.now();

                    if (drift > SUSPEND_DRIFT_SEC) {
                        Printer.countdownClear();
                        Printer.warning(`makine ${Math.floor(drift / 60)} dk uyumuş görünüyor — oturum kontrol ediliyor...`);

                        const budget = warmupTime.diff(TimeUtils.now(), 'seconds');
                        const wake = await guard.preflight({ budgetSec: budget });

                        if (wake.ok) {
                            Printer.success('oturum uykudan sağ çıktı, pusu devam ediyor.');
                        } else {
                            await callForLogin(`Makine uykudan döndü ama oturum düşmüş. Satışa ${budget}sn var.`);
                        }
                        nextBeat = TimeUtils.now().add(HEARTBEAT_SEC, 'seconds');
                        continue;
                    }

                    // ── HEDEF ÖNCESİ SON YENİLEME ──
                    // Hız sınırı yüzünden satış anında yenileyemeyebiliriz.
                    // Bu yüzden T-7dk'da bilerek bir kez yeniliyoruz: token
                    // ~19 dakika yaşadığı için tüm satış penceresini kapatır ve
                    // sıcak döngüde yenilemeye hiç ihtiyaç kalmaz.
                    const hedefeKalan = targetMoment.diff(TimeUtils.now(), 'seconds');

                    if (!sonYenilemeYapildi && hedefeKalan <= PRE_WARMUP_RENEW_SEC && guard.canRenew()) {
                        sonYenilemeYapildi = true;
                        Printer.countdownClear();

                        const bekle = guard.renewAvailableIn();
                        if (bekle > 0) {
                            Printer.warning(`son yenileme hız sınırında (${bekle}sn) — mevcut token ile devam.`);
                        } else {
                            const son = await guard.renew();
                            const exp = guard.expiresAt();
                            Printer.info(son.ok
                                ? `satış öncesi son yenileme yapıldı — token ${exp ? exp.format('HH:mm:ss') : '?'} kadar geçerli.`
                                : `satış öncesi yenileme başarısız: ${son.error}`);
                        }
                        nextBeat = TimeUtils.now().add(HEARTBEAT_SEC, 'seconds');
                        continue;
                    }

                    if (TimeUtils.now().isBefore(nextBeat)) continue;
                    nextBeat = TimeUtils.now().add(HEARTBEAT_SEC, 'seconds');

                    // Son yenilemeden sonra hız sınırı penceresini boş tutuyoruz:
                    // buradan sonra sadece oturumu doğrula, yenilemeye dokunma.
                    if (sonYenilemeYapildi) {
                        const kontrol = await guard.verify();
                        if (!kontrol.ok) {
                            Printer.countdownClear();
                            Printer.warning(`oturum doğrulanamadı (HTTP ${kontrol.status}) — satışa ${hedefeKalan}sn var.`);
                        }
                        continue;
                    }

                    // Tarif hâlâ yoksa: token ölmeye yaklaştığı ilk anda sayfayı
                    // yenileyip SPA'nın refresh çağrısını yakalıyoruz. Gece boyu
                    // süren pusuda bu fırsat kendiliğinden doğar — kaçırmayalım.
                    if (!guard.canRenew()) {
                        const budget = warmupTime.diff(TimeUtils.now(), 'seconds');
                        const learn = await guard.learnIfNeeded({ budgetSec: budget });
                        if (learn.learned) {
                            Printer.countdownClear();
                            Printer.success('refresh tarifi öğrenildi — token artık kendi kendine yenilenecek.');
                        }
                    }

                    // nabiz: tokeni tazele + oturumu canli tut
                    const beat = await guard.beat();

                    if (beat.ok) {
                        if (beat.renewed || beat.swapped) {
                            Printer.countdownClear();
                            const left = guard.secondsLeft();
                            const omur = left === null ? '' : ` — ${Math.floor(left / 60)} dk ömür`;
                            Printer.info(beat.renewed
                                ? `token yenilendi (#${guard.renewCount})${omur}.`
                                : `token tazelendi (#${guard.swapCount})${omur}.`);
                        }
                        continue;
                    }

                    Printer.countdownClear();
                    Printer.warning(`token doğrulanamadı (HTTP ${beat.status}). kurtarılıyor...`);

                    // warm-up'a bol vaktimiz varsa sayfa yenilemeyi de deneyebiliriz
                    const secsToWarmup = warmupTime.diff(TimeUtils.now(), 'seconds');
                    const rescue = await guard.preflight({ budgetSec: secsToWarmup });

                    if (rescue.ok) {
                        Printer.success('token kurtarıldı, bekleme devam ediyor.');
                    } else {
                        await callForLogin(`Oturum düştü. Satışa ${secsToWarmup}sn var.`);
                    }
                }
                Printer.countdownClear();
            }

            Printer.newline();
            Printer.warningBox('  WARM-UP FAZI! 60 saniye kaldı.', '⚠ WARM-UP');

            // son pahali kontrol noktasi: buradan sonra sayfa yenilemek hizi oldurur
            Printer.spin('token warm-up kontrolü...');
            const pre = await guard.preflight({
                budgetSec: targetMoment.diff(TimeUtils.now(), 'seconds'),
            });

            if (pre.ok) {
                const left = guard.secondsLeft();
                Printer.spinSuccess(
                    left === null
                        ? 'token canlı, tetik hazır.'
                        : `token canlı (kalan ömür: ${left}s).`
                );
            } else {
                Printer.spinFail(`token doğrulanamadı (HTTP ${pre.status}).`);
                await callForLogin("Token warm-up'ta ölü görünüyor — HEMEN giriş yap.");
            }

            const triggerTime = targetMoment.clone().subtract(5, 'seconds');
            while (TimeUtils.now().isBefore(triggerTime)) {
                const remaining = Math.ceil(targetMoment.diff(TimeUtils.now(), 'milliseconds') / 1000);
                Printer.countdown('satışa kalan', remaining);
                await TimeUtils.delay(50);
            }
            Printer.countdownClear();

            Printer.newline();
            Printer.warning(chalk.yellow.bold('5 SANİYE KALDI! tetik hazır...'));

            while (TimeUtils.now().isBefore(targetMoment)) {
                await TimeUtils.delay(5);
            }

            // ── SATIŞ BAŞLADI ──
            Printer.newline();
            Printer.box(
                chalk.greenBright.bold(`  ⚡ SATIŞ BAŞLADI! [${TimeUtils.now().format('HH:mm:ss.SSS')}]`),
                { borderColor: 'greenBright', type: 'double' }
            );
            Printer.newline();

            // Satis aninda takilan bir istegi 8sn beklemek sirayi tikar.
            api.timeoutMs = 4000;

            // ── STEP 1: MAÇ ARA ──
            let eventId = eventIdOpt;

            if (!eventId) {
                Printer.step(1, TOTAL_STEPS, 'maç aranıyor...');
                Printer.spin(`"${teamName}" aranıyor...`);

                while (!eventId) {
                    try {
                        const res = await api.getAllEvents(session.options.GENRE_ID);
                        if (await handleAuth(res)) continue;

                        const list = res.data?.valueList || res.data?.data?.valueList;
                        if (Array.isArray(list)) {
                            const match = list.find(e => e.name && e.name.toLowerCase().includes(teamName.toLowerCase()));
                            if (match) {
                                eventId = match.id || match.eventId;
                                Printer.spinSuccess(`maç bulundu: ${chalk.white(match.name)} (ID: ${chalk.cyan(eventId)})`);
                                session.lastEventId = eventId;
                            }
                        }
                    } catch(e) {
                        Printer.spinFail(`maç aranırken hata: ${e.message}`);
                        Printer.spin('tekrar deneniyor...');
                    }
                    if (!eventId) await TimeUtils.delay(1000);
                }
            } else {
                Printer.step(1, TOTAL_STEPS, `doğrudan Event ID ${chalk.cyan(eventId)} kullanılıyor...`);
                session.lastEventId = eventId;
            }

            // ── STEP 2: KATEGORİLER ──
            Printer.step(2, TOTAL_STEPS, 'kategoriler çekiliyor...');
            Printer.spin('kategori listesi alınıyor...');

            let categories = null;
            while (!categories) {
                try {
                    const res = await api.getCategories(eventId);
                    if (await handleAuth(res)) continue;

                    const cats = res.data?.valueList || res.data?.data?.valueList;
                    if (Array.isArray(cats) && cats.length > 0) {
                        categories = cats.sort((a, b) => (a.price || 0) - (b.price || 0));
                        Printer.spinSuccess(`${chalk.white(categories.length)} kategori çekildi.`);
                    }
                } catch(e) {
                    Printer.spinFail(`kategoriler çekilirken hata: ${e.message}`);
                    Printer.spin('tekrar deneniyor...');
                }
                if (!categories) await TimeUtils.delay(750);
            }

            // ── STEP 3+4: BLOK ARA VE SEPETE AT ──
            //
            // Eskiden bunlar ayriydi: ilk blok bulununca arama durur, sepete
            // ekleme denenir, basarisiz olsa bile pes edilirdi. Sabahki derbide
            // tam olarak bu oldu — blok vardi, ekleme reddedildi, bot "basarili"
            // deyip cikti. Artik ekleme basarisiz olursa siradaki bloga/kategoriye
            // devam ediyoruz.
            Printer.step(3, TOTAL_STEPS, 'uygun blok aranıyor...');
            let blockId = null, seatCategoryId = null, variantId = null;
            let sepetSonucu = null;

            const seats = Math.max(1, parseInt(session.options.SEAT_COUNT, 10) || 1);

            /**
             * Bir bloğu sepete atmayı dener. Passo'nun iki satış akışı var;
             * hangisinin geçerli olduğunu deneyerek buluyoruz.
             *
             *   1. addbestseatstobasket — "en iyi koltuğu bul" akışı
             *   2. getseats + addseattobasket — koltuk haritası akışı (derbi)
             *
             * @returns {Promise<{ok:boolean, message:string, res:Object}>}
             */
            const sepeteAt = async (bId, catId, vId) => {
                // ── Akış 1 ──
                Printer.spin('addBestSeatsToBasket deneniyor...');
                let res = await api.addBestSeatsToBasket(eventId, bId, catId, vId, seats);
                for (let i = 0; i < 3 && await handleAuth(res); i++) {
                    res = await api.addBestSeatsToBasket(eventId, bId, catId, vId, seats);
                }
                if (isSuccess(res)) return { ok: true, message: 'en iyi koltuk', res };

                const ilkHata = errorMessage(res);
                Printer.spin(`en iyi koltuk olmadı (${ilkHata}) — koltuk haritası deneniyor...`);

                // ── Akış 2: koltukları çek, boş olanı seç ──
                let sRes = await api.getSeats(eventId, catId, bId);
                if (await handleAuth(sRes)) sRes = await api.getSeats(eventId, catId, bId);

                const koltuklar = sRes.data?.value || sRes.data?.valueList;
                if (!Array.isArray(koltuklar) || koltuklar.length === 0) {
                    return { ok: false, message: `koltuk listesi boş (${ilkHata})`, res };
                }

                const bos = koltuklar.filter(s => !s.isSold && !s.isReserved);
                if (bos.length === 0) {
                    return { ok: false, message: `blokta boş koltuk yok (${koltuklar.length} koltuk dolu)`, res: sRes };
                }

                Printer.spin(`${bos.length} boş koltuk bulundu, sepete atılıyor...`);

                // İstenen adet kadar koltuk; her biri ayrı çağrı.
                let sonRes = null, eklenen = 0;
                for (const koltuk of bos.slice(0, seats)) {
                    const p = {
                        seatId: koltuk.id,
                        seatClassId: koltuk.refSeatClassID,   // yanıttaki seatClassId 0 geliyor
                        blockId: bId,                          // yanıttaki blockId de 0
                        seatCategoryId: catId,
                        seatCategoryVariantId: vId,
                        eventId,
                    };

                    sonRes = await api.addSeatToBasket(p);
                    if (await handleAuth(sonRes)) sonRes = await api.addSeatToBasket(p);

                    // İmzasız reddedildiyse cvr/utc ile bir kez daha dene:
                    // gerçek isteğin imzalı olup olmadığını gözlemleyemedik.
                    if (!isSuccess(sonRes)) {
                        sonRes = await api.addSeatToBasket({ ...p, signed: true });
                    }

                    if (isSuccess(sonRes)) eklenen++;
                    else break;
                }

                if (eklenen > 0) return { ok: true, message: `koltuk haritası (${eklenen} koltuk)`, res: sonRes };
                return { ok: false, message: errorMessage(sonRes), res: sonRes };
            };

            // "başlat kroki" → kategori zincirini atla, doğrudan kroki yolunu
            // sına. Kroki yolunu canlı bir etkinlikte doğrulamanın tek yolu bu:
            // aksi halde kategori zinciri önce başarılı olup onu hiç denemiyor.
            for (const cat of (krokiZorla ? [] : categories)) {
                const catId = cat.id || cat.seatCategoryId;
                let vId = cat.variantId || cat.seatCategoryVariantId;

                if (!vId) {
                    try {
                        let vRes = await api.getVariants(eventId, catId);
                        if (await handleAuth(vRes)) vRes = await api.getVariants(eventId, catId);

                        const vList = vRes.data?.value?.variants || vRes.data?.valueList || vRes.data?.value || vRes.data;
                        if (Array.isArray(vList) && vList.length > 0) {
                            vId = vList[0].id || vList[0].seatCategoryVariantId;
                        }
                    } catch(e) {
                        Printer.warning(`varyant çekilirken hata (Kategori ${catId}): ${e.message}`);
                    }
                }

                if (!vId) {
                    Printer.info(`kategori ${chalk.gray(catId)}: varyant yok, atlanıyor...`);
                    continue;
                }

                await TimeUtils.delay(750);
                try {
                    let bRes = await api.getBlocks(eventId, catId);
                    if (await handleAuth(bRes)) bRes = await api.getBlocks(eventId, catId);

                    const blocks = bRes.data?.valueList || bRes.data?.items || bRes.data?.data?.valueList;
                    
                    if (Array.isArray(blocks) && blocks.length > 0) {
                        // Ilk blokta pes etme: reddedilirse siradakini dene.
                        for (const b of blocks) {
                            const bId = b.id || b.blockId;
                            Printer.success(`blok bulundu: ${chalk.cyan(bId)} (kategori: ${chalk.cyan(catId)})`);

                            const sonuc = await sepeteAt(bId, catId, vId);
                            if (sonuc.ok) {
                                blockId = bId; seatCategoryId = catId; variantId = vId;
                                sepetSonucu = sonuc;
                                break;
                            }

                            Printer.warning(`blok ${bId} olmadı: ${sonuc.message} — sonraki blok...`);
                            sepetSonucu = sonuc;   // son hatayı sakla
                            await TimeUtils.delay(120);
                        }
                        if (blockId) break;
                    }
                } catch(e) {
                    Printer.warning(`blok aranırken hata (Kategori ${catId}): ${e.message}`);
                }

                Printer.info(`kategori ${chalk.gray(catId)}: blok yok, sonraki...`);
            }


            /**
             * Kroki yolu: tüm stadyumu tek çağrıda çekip satılabilir koltuğu
             * doğrudan seçer.
             *
             * Neden var: `getavailableblocklist` bu etkinlik tipinde güvenilmez.
             * Derbide 10:07'de blok döndürdü, 10:18'de "hiç yok" dedi; oysa aynı
             * anda kroki binlerce satılabilir koltuk gösteriyordu. Kroki 1.9
             * saniyede tek çağrı, kategori zinciri ise 750ms'lik beklemelerle
             * 10 saniyeden uzun.
             */
            const krokidenDene = async () => {
                Printer.spin('kroki çekiliyor (tüm stadyum)...');

                let vt = await api.getVenueTemplate(eventId);
                if (await handleAuth(vt)) vt = await api.getVenueTemplate(eventId);

                const templateId = vt.data?.value?.id || vt.data?.value?.venueTemplateId || vt.data?.value;
                if (!templateId || typeof templateId === 'object') {
                    return { ok: false, message: 'venueTemplateId çözülemedi' };
                }

                let all = await api.getAllSeats(eventId, templateId);
                if (await handleAuth(all)) all = await api.getAllSeats(eventId, templateId);

                // HTTP hatasini "koltuk yok" diye raporlamak gercek sebebi
                // gizliyordu: Kocaelispor'da getallseats 400 donuyordu ama ekran
                // "krokide 0 koltuk" yaziyordu. Once cagri tuttu mu ona bak.
                if (!isSuccess(all)) {
                    return {
                        ok: false,
                        message: `getallseats HTTP ${all.status} (venueTemplateId=${templateId}) — ` +
                            `bu etkinlik kroki akışını desteklemiyor olabilir`,
                    };
                }

                const hepsi = SeatFinder.flattenBlocks(all.data);
                const satilabilir = SeatFinder.sellableSeats(hepsi);

                if (hepsi.length === 0) {
                    return { ok: false, message: 'kroki koltuk listesi boş — form akışlı etkinlik olabilir' };
                }
                if (satilabilir.length === 0) {
                    return { ok: false, message: `krokide ${hepsi.length} koltuk var, satılabilir yok (hepsi dolu/kapalı)` };
                }

                Printer.spin(`krokide ${satilabilir.length} satılabilir koltuk — varyant çözülüyor...`);

                // Varyant tek eksik alan; kategori başına bir kez çözüp önbellekle.
                const varyantCache = new Map();
                const varyantBul = async (catId) => {
                    if (varyantCache.has(catId)) return varyantCache.get(catId);
                    let vRes = await api.getVariants(eventId, catId);
                    if (await handleAuth(vRes)) vRes = await api.getVariants(eventId, catId);
                    const vList = vRes.data?.value?.variants || vRes.data?.valueList || vRes.data?.value;
                    const vId = Array.isArray(vList) && vList.length
                        ? (vList[0].id || vList[0].seatCategoryVariantId) : null;
                    varyantCache.set(catId, vId);
                    return vId;
                };

                const secilen = SeatFinder.pickSeats(satilabilir, seats);
                let eklenen = 0, sonRes = null, sonMesaj = 'koltuk denenemedi';

                for (const koltuk of secilen) {
                    const vId = await varyantBul(koltuk.refSeatCategoryId);
                    if (!vId) { sonMesaj = `kategori ${koltuk.refSeatCategoryId} için varyant yok`; continue; }

                    const p = SeatFinder.toBasketParams(koltuk, { eventId, seatCategoryVariantId: vId });
                    Printer.spin(`koltuk ${koltuk.blockName} ${koltuk.rowName}/${koltuk.displayName} deneniyor...`);

                    sonRes = await api.addSeatToBasket(p);
                    if (await handleAuth(sonRes)) sonRes = await api.addSeatToBasket(p);
                    if (!isSuccess(sonRes)) sonRes = await api.addSeatToBasket({ ...p, signed: true });

                    if (isSuccess(sonRes)) {
                        eklenen++;
                        blockId = koltuk.blockId;
                        seatCategoryId = koltuk.refSeatCategoryId;
                        variantId = vId;
                    } else {
                        sonMesaj = errorMessage(sonRes);
                    }
                }

                if (eklenen > 0) return { ok: true, message: `kroki (${eklenen} koltuk)`, res: sonRes };
                return { ok: false, message: sonMesaj, res: sonRes };
            };

            // Kategori zinciri sonuç vermediyse krokiye düş. Sabah derbide
            // tam burada "tükendi" deyip çıkmıştı; oysa kroki doluydu.
            if (!blockId) {
                Printer.warning(krokiZorla
                    ? 'kroki yolu zorlandı (kategori zinciri atlandı)...'
                    : 'kategori zinciri boş döndü — kroki yoluna geçiliyor...');
                const kroki = await krokidenDene();
                if (kroki.ok) {
                    sepetSonucu = kroki;
                } else {
                    Printer.warning(`kroki yolu da olmadı: ${kroki.message}`);
                    sepetSonucu = sepetSonucu || kroki;
                }
            }

            if (!blockId) {
                Printer.spinStop();
                Printer.newline();
                Printer.errorBox(
                    (sepetSonucu
                        // Blok vardi ama sepete atilamadi — "tukendi" demek yanlis
                        // teshis olur. Passo'nun son sozunu goster.
                        ? `  Bloklar bulundu ama hiçbiri sepete atılamadı.\n` +
                          `  Son hata: ${chalk.white(sepetSonucu.message)}`
                        : '  Uygun blok hiçbir kategoride bulunamadı.\n  Biletler tükenmiş olabilir.'),
                    '✖ SEPETE ATILAMADI'
                );
                return;
            }

            // ── STEP 4: SONUÇ ──
            Printer.step(4, TOTAL_STEPS, 'sepete eklendi...');

            {
                Printer.spinSuccess(`sepete eklendi! (${sepetSonucu.message})`);

                // ── STEP 5: BAŞARI ──
                Printer.newline();
                Printer.step(5, TOTAL_STEPS, 'tamamlandı!');
                Printer.newline();

                Printer.box(
                    chalk.greenBright.bold(
                        '\n' +
                        '   ██████╗ ██╗██╗     ███████╗████████╗\n' +
                        '   ██╔══██╗██║██║     ██╔════╝╚══██╔══╝\n' +
                        '   ██████╔╝██║██║     █████╗     ██║   \n' +
                        '   ██╔══██╗██║██║     ██╔══╝     ██║   \n' +
                        '   ██████╔╝██║███████╗███████╗   ██║   \n' +
                        '   ╚═════╝ ╚═╝╚══════╝╚══════╝   ╚═╝   \n' +
                        '\n' +
                        '   SEPETE EKLENDİ! TARAYICIYI YENİLEYİN. 10 DAKİKA SÜRENİZ VAR!!!\n'
                    ),
                    { borderColor: 'greenBright', type: 'double' }
                );

                Printer.newline();
                Printer.raw('\x07'); // beep
                success = true;
            }

        } catch (err) {
            Printer.spinStop();
            Printer.errorBox(`bot hatası: ${err.message || err.toString()}`, '✖ HATA');
        } finally {
            if (!success) {
                Printer.warning('işlem başarısız. tarayıcı kapatılıyor...');
                await browser.close();
                session.session.connected = false;
            } else {
                Printer.newline();
                Printer.spin('satın alım için tarayıcı ekrana getiriliyor...');
                try {
                    await browser.close();
                    const visibleBrowser = await createBrowser([
                        '--disable-web-security',
                        '--disable-features=IsolateOrigins,site-per-process',
                    ], false);
                    await visibleBrowser.goto('https://www.passo.com.tr');
                    
                    session.session.browser = visibleBrowser;
                    session.session.api = new PassoApiClient(visibleBrowser);
                    Printer.spinSuccess('tarayıcı açıldı. lütfen işlemi tarayıcıdan tamamlayın.');
                } catch(e) {
                    Printer.spinFail('tarayıcı açılamadı, sepette biletiniz olabilir, manuel kontrol edin.');
                }
            }
        }
    }
};
