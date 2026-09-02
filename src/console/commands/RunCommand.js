const Printer = require('../Printer');
const TimeUtils = require('../../utils/TimeUtils');
const chalk = require('chalk');
const { createBrowser } = require('./ConnectCommand');
const PassoApiClient = require('../../api/PassoApiClient');

module.exports = {
    name: 'başlat',
    aliases: ['baslat', 'run', 'exploit'],
    description: 'bilet düşürme botunu başlat',
    usage: 'başlat',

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
                Printer.warningBox(
                    `  Token hedef saatten ÖNCE ölüyor.\n` +
                    `  Bot bekleme boyunca ${HEARTBEAT_SEC}sn'de bir tazelemeye çalışacak,\n` +
                    `  ama tarayıcıyı kapatma ve girişli kal.`,
                    '⚠ TOKEN HEDEFTEN ÖNCE ÖLÜYOR'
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

                while (TimeUtils.now().isBefore(warmupTime)) {
                    const remaining = warmupTime.diff(TimeUtils.now(), 'seconds');
                    Printer.countdown('warm-up\'a kalan', remaining);
                    await TimeUtils.delay(1000);

                    if (TimeUtils.now().isBefore(nextBeat)) continue;
                    nextBeat = TimeUtils.now().add(HEARTBEAT_SEC, 'seconds');

                    // nabiz: tokeni tazele + oturumu canli tut
                    const beat = await guard.beat();

                    if (beat.ok) {
                        if (beat.swapped) {
                            Printer.countdownClear();
                            Printer.info(`token tazelendi (#${guard.swapCount}).`);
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

            // ── STEP 3: BLOK ARA ──
            Printer.step(3, TOTAL_STEPS, 'uygun blok aranıyor...');
            let blockId = null, seatCategoryId = null, variantId = null;

            for (const cat of categories) {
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
                        blockId = blocks[0].id || blocks[0].blockId;
                        seatCategoryId = catId;
                        variantId = vId;
                        Printer.success(`blok bulundu: ${chalk.cyan(blockId)} (kategori: ${chalk.cyan(catId)})`);
                        break;
                    }
                } catch(e) {
                    Printer.warning(`blok aranırken hata (Kategori ${catId}): ${e.message}`);
                }

                Printer.info(`kategori ${chalk.gray(catId)}: blok yok, sonraki...`);
            }

            if (!blockId) {
                Printer.newline();
                Printer.errorBox(
                    '  Uygun blok hiçbir kategoride bulunamadı.\n  Biletler tükenmiş olabilir.',
                    '✖ BLOK BULUNAMADI'
                );
                return;
            }

            // ── STEP 4: SEPETE EKLE ──
            Printer.step(4, TOTAL_STEPS, 'sepete ekleniyor...');
            Printer.spin('addBestSeatsToBasket çağrılıyor...');

            await TimeUtils.delay(50);
            const seats = Math.max(1, parseInt(session.options.SEAT_COUNT, 10) || 1);
            let addRes = await api.addBestSeatsToBasket(eventId, blockId, seatCategoryId, variantId, seats);

            // en kritik istek: token reddedilirse birakmadan tekrar dene
            for (let i = 0; i < 3 && await handleAuth(addRes); i++) {
                addRes = await api.addBestSeatsToBasket(eventId, blockId, seatCategoryId, variantId, seats);
            }

            if (addRes.status === 200 && (!addRes.data?.error)) {
                Printer.spinSuccess(`sepete eklendi! (${seats} bilet)`);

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
            } else {
                Printer.spinFail('sepete eklenemedi.');
                Printer.newline();
                Printer.errorBox(
                    JSON.stringify(addRes.data, null, 2),
                    '✖ SEPET HATASI'
                );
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
