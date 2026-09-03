const chalk = require('chalk');
const moment = require('moment');

const ui = require('./ui');
const Settings = require('../config/Settings');
const PassoClient = require('../core/PassoClient');
const TimeUtils = require('../utils/TimeUtils');
const { PassoError } = require('../core/errors');

const BACK = ui.BACK;

/**
 * Bilet alma asistanı.
 *
 * Tasarım kuralı: kullanıcı hiçbir komut ezberlemez, hiçbir teknik terim görmez.
 * Her ekranda ne olduğu, ne yapması gerektiği ve nasıl geri döneceği yazılıdır.
 */
class Wizard {
    constructor(options = {}) {
        this.settings = options.settings || Settings.load();
        this.client = new PassoClient(this.settings.all());
        this.abort = null;
        this.note = '';
        this._wireEvents();
        this._wireSignals();
    }

    // ── olay köprüsü: teknik günlükleri sade cümlelere çevirir ──

    _wireEvents() {
        this.client.on('log', e => {
            switch (e.code) {
                case 'chrome.missing':
                    ui.warn('Bilgisayarında Google Chrome bulunamadı. Kurulu değilse Passo doğrulaması takılabilir.');
                    break;
                case 'clock.offset':
                    ui.info(`Bilgisayarının saati kaymış — otomatik düzeltildi (${Math.abs(e.offsetMs)} ms).`);
                    break;
                case 'token.swap':
                    this.note = 'oturum tazelendi, her şey yolunda';
                    break;
                case 'token.dead':
                    this.note = 'oturum kontrol ediliyor...';
                    break;
                case 'token.rescued':
                    this.note = 'oturum kurtarıldı, beklemeye devam';
                    break;
                case 'token.lost':
                    ui.countdownClear();
                    ui.warn('Passo oturumun düşmüş. Bilet anına kadar tekrar giriş yapman gerekebilir.');
                    break;
                case 'stock.empty':
                case 'basket.retry':
                    ui.spinText(`yer aranıyor... ${chalk.gray(e.message.match(/#\d+/)?.[0] || '')}`);
                    break;
                case 'block.found':
                    ui.spinText('yer bulundu, sepete ekleniyor...');
                    break;
                case 'event.resolved':
                    ui.spinText('maç bulundu, kategoriler taranıyor...');
                    break;
            }
        });

        this.client.on('phase', e => {
            if (e.phase === 'warmup') {
                ui.countdownClear();
                ui.info('Son hazırlık yapılıyor (oturum kontrolü)...');
            }

            if (e.phase === 'fire') {
                ui.countdownClear();
                ui.blank();
                ui.box(chalk.greenBright.bold(`SATIŞ BAŞLADI  ${e.at || ''}`), { color: 'greenBright' });
            }

            if (e.phase === 'acquire') {
                ui.countdownClear();
                ui.spin('yer aranıyor...');
            }
        });

        this.client.on('tick', e => {
            if (e.phase === 'wait' || e.phase === 'countdown') {
                ui.countdown(e.remainingMs, this.note);
            }
        });
    }

    _wireSignals() {
        process.on('SIGINT', () => {
            // Bekleme sırasında Ctrl+C ham tuş olarak yakalanıyor; buraya
            // sadece menülerdeyken düşer → programdan çık.
            if (this.abort) { this.abort.abort(); return; }
            this._farewell().then(() => process.exit(0));
        });
    }

    // ── ana akış ────────────────────────────────────────

    async start() {
        ui.clear();
        ui.banner();

        ui.box(
            `${chalk.white.bold('Nasıl çalışır?')}\n` +
            `${chalk.gray('1.')} Passo hesabına bir kez giriş yaparsın.\n` +
            `${chalk.gray('2.')} Hangi maç, hangi gün-saat, kaç bilet — birlikte seçeriz.\n` +
            `${chalk.gray('3.')} Program satış saatine kadar bekler ve biletini sepete atar.\n` +
            `${chalk.gray('4.')} Ödeme ekranı açılır, kartla ödemeyi sen yaparsın.`,
            { color: 'gray', title: chalk.white.bold(' hoş geldin ') }
        );

        while (true) {
            const action = await this._mainMenu();
            try {
                if (action === 'buy')      await this.buyFlow();
                if (action === 'plan')     await this.runSavedPlan();
                if (action === 'browse')   await this.browseEvents();
                if (action === 'account')  await this.accountScreen();
                if (action === 'settings') await this.settingsScreen();
                if (action === 'expert')   { await this.expertConsole(); return; }
                if (action === 'quit')     { await this._farewell(); process.exit(0); }
            } catch (err) {
                ui.countdownClear();
                ui.spinStop();
                await this._showError(err);
            }
        }
    }

    async _mainMenu() {
        const plan = this._savedPlan();
        const items = [
            { name: '🎫  Bilet al', value: 'buy', hint: '— adım adım, en baştan' },
        ];

        if (plan) {
            items.push({
                name: '⚡  Kayıtlı planımı çalıştır',
                value: 'plan',
                hint: `— ${plan.label}`,
            });
        }

        items.push(
            { name: '🔎  Maçlara göz at', value: 'browse' },
            { name: '👤  Hesabım', value: 'account', hint: '— giriş durumu' },
            { name: '⚙️   Ayarlar', value: 'settings' },
            ui.separator(),
            { name: '🛠   Gelişmiş konsol', value: 'expert', hint: '— komut yazmayı bilenler için' },
            { name: '🚪  Çıkış', value: 'quit' },
        );

        ui.blank();
        return ui.menu('Ne yapmak istersin?', items);
    }

    // ── 1. adım: hesap ──────────────────────────────────

    async ensureConnected() {
        if (this.client.session.connected && this.client.browser?.isAlive()) return true;

        ui.spin('Passo hesabın kontrol ediliyor...');
        try {
            await this.client.connect({ interactive: false });
            ui.spinOk(`Giriş yapılmış. ${chalk.gray(`(kullanıcı no: ${this.client.session.userId})`)}`);
            return true;
        } catch (err) {
            ui.spinStop();

            if (!(err instanceof PassoError) || err.code !== 'AUTH_REQUIRED') throw err;

            ui.blank();
            ui.warnBox(
                'Passo hesabına giriş yapman gerekiyor.\n\n' +
                'Şimdi bir tarayıcı penceresi açılacak.\n' +
                'Oradan Passo\'ya normal şekilde giriş yap —\n' +
                'gerisini program kendisi hallediyor, ENTER\'a basmana gerek yok.',
                ' GİRİŞ GEREKLİ '
            );
            ui.blank();

            const go = await ui.confirm('Tarayıcıyı açayım mı?', true);
            if (!go) {
                ui.blank();
                ui.hint('Giriş yapmadan bilet alınamıyor. Hazır olduğunda ana menüden tekrar dene.');
                ui.blank();
                return false;
            }

            ui.spin('tarayıcı açılıyor, giriş bekleniyor...');
            try {
                await this.client.connect({ interactive: true });
                ui.spinOk(`Giriş tamam! ${chalk.gray(`(kullanıcı no: ${this.client.session.userId})`)}`);
                return true;
            } catch (err2) {
                ui.spinStop();
                throw err2;
            }
        }
    }

    // ── 2. adım: maç ────────────────────────────────────

    async pickEvent() {
        while (true) {
            const how = await ui.menu('Hangi maça bilet alacağız?', [
                { name: '📋  Listeden seçeyim', value: 'list' },
                { name: '🔤  Takım adıyla arayayım', value: 'search' },
                { name: '#️⃣   Maç numarasını (Event ID) biliyorum', value: 'id', hint: '— passo linkindeki numara' },
                ui.separator(),
                { name: '←   Geri', value: BACK },
            ]);

            if (how === BACK) return BACK;

            let query = '';
            if (how === 'search') {
                query = await ui.text('Takım veya maç adı:', {
                    validate: v => v.trim().length >= 2 || 'En az 2 harf yaz.',
                });
            }

            if (how === 'id') {
                const id = await ui.text('Maç numarası (sadece rakam):', {
                    validate: v => /^\d{3,}$/.test(v.trim()) || 'Sadece rakam gir (örn: 11711234).',
                });
                return { id: id.trim(), name: `#${id.trim()}` };
            }

            ui.spin('maçlar getiriliyor...');
            let events;
            try {
                events = await this.client.listEvents({ query, limit: 60 });
                ui.spinOk(`${events.length} maç bulundu.`);
            } catch (err) {
                ui.spinFail('maçlar getirilemedi.');
                throw err;
            }

            if (events.length === 0) {
                ui.warn(query ? `"${query}" ile eşleşen maç yok.` : 'Şu an listelenen maç yok.');
                ui.hint('Farklı bir yazım dene ya da listeden seçmeyi kullan.');
                continue;
            }

            const choice = await ui.menu('Maçı seç:', [
                ...events.map(e => ({
                    name: e.name,
                    value: e,
                    hint: this._eventDate(e),
                })),
                ui.separator(),
                { name: '←  Geri', value: BACK },
            ], { pageSize: 14 });

            if (choice === BACK) continue;
            return { id: choice.id, name: choice.name, date: choice.date };
        }
    }

    _eventDate(e) {
        if (!e.date) return '';
        const m = moment(e.date);
        return m.isValid() ? m.format('DD.MM.YYYY HH:mm') : String(e.date).slice(0, 16);
    }

    // ── 3. adım: zaman ──────────────────────────────────

    async pickTime() {
        while (true) {
            const day = await ui.menu('Biletler ne zaman satışa çıkıyor?', [
                { name: '📅  Bugün', value: 'today' },
                { name: '📅  Yarın', value: 'tomorrow' },
                { name: '📅  Başka bir gün', value: 'other' },
                ui.separator(),
                { name: '🚀  Satış zaten başladı — hemen denesin', value: 'now' },
                { name: '←   Geri', value: BACK },
            ]);

            if (day === BACK) return BACK;
            if (day === 'now') return null;

            let date = moment();
            if (day === 'tomorrow') date = moment().add(1, 'day');

            if (day === 'other') {
                const input = await ui.text('Tarih (gün.ay.yıl — örn 17.05.2026):', {
                    validate: v => moment(v.trim(), 'DD.MM.YYYY', true).isValid() || 'Şu biçimde yaz: 17.05.2026',
                });
                date = moment(input.trim(), 'DD.MM.YYYY', true);
            }

            const timeStr = await ui.text('Saat kaçta? (örn 12:00):', {
                filter: v => String(v).trim().replace(/[.,\s]/g, ':').replace(/^(\d{2})(\d{2})$/, '$1:$2'),
                validate: v => moment(v, 'HH:mm', true).isValid() || 'Şu biçimde yaz: 12:00',
            });

            const [hh, mm] = timeStr.split(':');
            const target = date.clone().hour(+hh).minute(+mm).second(0).millisecond(0);

            if (target.isAfter(this.client.now())) return target;

            // Geçmiş saat: sessizce kabul etme, sor.
            ui.blank();
            ui.warn(`${target.format('DD.MM.YYYY HH:mm')} zaten geçti.`);
            const fix = await ui.menu('Ne yapalım?', [
                { name: `📅  Yarın ${timeStr} olsun`, value: 'tomorrow' },
                { name: '✏️   Saati yeniden gireyim', value: 'retry' },
                { name: '🚀  Satış açık, hemen denesin', value: 'now' },
            ]);

            if (fix === 'tomorrow') return target.add(1, 'day');
            if (fix === 'now') return null;
        }
    }

    // ── 4. adım: adet ───────────────────────────────────

    async pickSeats() {
        const def = this.settings.get('seats') || 1;
        const choice = await ui.menu('Kaç bilet alalım?', [
            { name: '1 bilet', value: 1 },
            { name: '2 bilet', value: 2 },
            { name: '3 bilet', value: 3 },
            { name: '4 bilet', value: 4 },
            { name: 'Başka bir sayı', value: 'other' },
            ui.separator(),
            { name: '←  Geri', value: BACK },
        ], { pageSize: 8 });

        if (choice === BACK) return BACK;
        if (choice !== 'other') return choice;

        const n = await ui.text(`Kaç bilet? (varsayılan ${def})`, {
            default: String(def),
            validate: v => (/^\d+$/.test(v.trim()) && +v > 0 && +v <= 10) || '1 ile 10 arasında bir sayı gir.',
        });
        return parseInt(n, 10);
    }

    // ── 5. adım: onay + çalıştırma ──────────────────────

    async buyFlow(preset = {}) {
        ui.step(1, 5, 'HESAP');
        const connected = await this.ensureConnected();
        if (!connected) return;

        ui.step(2, 5, 'MAÇ SEÇİMİ');
        const event = preset.event || await this.pickEvent();
        if (event === BACK) return;

        ui.step(3, 5, 'SATIŞ ZAMANI');
        const at = await this.pickTime();
        if (at === BACK) return;

        ui.step(4, 5, 'BİLET ADEDİ');
        const seats = await this.pickSeats();
        if (seats === BACK) return;

        ui.step(5, 5, 'ONAY');
        ui.blank();
        ui.box(
            `${chalk.gray('Maç      ')} ${chalk.white.bold(event.name)}\n` +
            `${chalk.gray('Zaman    ')} ${chalk.white.bold(at ? at.format('DD.MM.YYYY  HH:mm:ss') : 'hemen (satış açık)')}\n` +
            `${chalk.gray('Bilet    ')} ${chalk.white.bold(seats + ' adet')}`,
            { color: 'cyan', title: chalk.white.bold(' PLANIN ') }
        );
        ui.blank();

        if (at) {
            const kalan = at.diff(this.client.now());
            ui.hint(`Satışa ${TimeUtils.humanize(kalan)} var. Başlatırsan program o ana kadar burada bekler.`);
            ui.hint('Bu sırada bilgisayarını kapatma; istediğin an Q ile iptal edebilirsin.');
            ui.blank();
        }

        const go = await ui.menu('Başlıyor muyuz?', [
            { name: '▶️   Evet, başlat', value: 'go' },
            { name: '💾  Planı kaydet ve başlat', value: 'save' },
            { name: '🧪  Önce prova yap', value: 'dry', hint: '— bilet almaz, sistemi test eder' },
            ui.separator(),
            { name: '↺   Baştan ayarla', value: 'again' },
            { name: '✖   Vazgeç', value: 'cancel' },
        ]);

        if (go === 'cancel') { ui.info('Vazgeçildi.'); return; }
        if (go === 'again')  return this.buyFlow();

        if (go === 'save') {
            this.settings.save({
                eventId: event.id,
                team: event.name,
                seats,
                targetTime: at ? at.format('DD.MM.YYYY HH:mm:ss') : '',
            });
            ui.ok('Plan kaydedildi — bir dahakine ana menüden tek tuşla çalıştırabilirsin.');
        }

        await this.execute({ event, at, seats, dryRun: go === 'dry' });
    }

    async execute({ event, at, seats, dryRun }) {
        this.abort = new AbortController();
        this.note = '';
        const releaseKeys = ui.onCancelKey(() => this.abort.abort());

        ui.blank();
        if (at) {
            ui.info(`Bekleme başladı — hedef ${chalk.white(at.format('DD.MM.YYYY HH:mm:ss'))}`);
        } else {
            ui.info('Deneme başlıyor...');
        }

        let result = null;
        let error = null;

        try {
            const runPromise = this.client.run({
                eventId: event.id,
                team: event.name && !event.name.startsWith('#') ? event.name : undefined,
                at,
                seats,
                dryRun,
                signal: this.abort.signal,
                deadlineMs: this.settings.get('deadlineSec') * 1000,
                warmupSec: this.settings.get('warmupSec'),
                heartbeatSec: this.settings.get('heartbeatSec'),
            });

            result = await runPromise;
        } catch (err) {
            error = err;
        } finally {
            releaseKeys();
            ui.countdownClear();
            this.abort = null;
        }

        if (result) return this._success(result, { dryRun });

        ui.spinStop();
        if (error instanceof PassoError && error.code === 'ABORTED') {
            ui.blank();
            ui.warn('İptal edildi. Ana menüye dönüyorum.');
            return;
        }

        await this._showError(error);

        const retry = await ui.menu('Ne yapalım?', [
            { name: '🔁  Tekrar dene', value: 'retry' },
            { name: '🏠  Ana menüye dön', value: 'menu' },
        ]);
        if (retry === 'retry') await this.execute({ event, at: null, seats, dryRun });
    }

    async _success(result, { dryRun }) {
        ui.spinOk(dryRun ? 'prova tamamlandı.' : 'bilet sepete eklendi!');
        ui.blank();

        if (dryRun) {
            ui.successBox(
                `Sistem çalışıyor. Gerçek satışta bu maçtan bilet alabilir.\n\n` +
                `${chalk.gray('Maç      ')} ${chalk.white(result.eventName || result.eventId)}\n` +
                `${chalk.gray('Kategori ')} ${chalk.white(result.category?.name || '—')}` +
                `${result.category?.price ? chalk.gray(` (₺${result.category.price})`) : ''}\n` +
                `${chalk.gray('Süre     ')} ${chalk.white(result.elapsedMs + ' ms')}`,
                ' PROVA BAŞARILI '
            );
            ui.blank();
            await ui.pause();
            return;
        }

        process.stdout.write('\x07');
        ui.successBox(
            `${chalk.white.bold('BİLETİN SEPETTE!')}\n\n` +
            `${chalk.gray('Maç      ')} ${chalk.white(result.eventName || result.eventId)}\n` +
            `${chalk.gray('Kategori ')} ${chalk.white(result.category?.name || '—')}` +
            `${result.category?.price ? chalk.gray(` (₺${result.category.price})`) : ''}\n` +
            `${chalk.gray('Bilet    ')} ${chalk.white(result.seats + ' adet')}\n\n` +
            `${chalk.yellowBright.bold('Ödemeyi tamamlamak için 10 dakikan var.')}`,
            ' BAŞARILI '
        );
        ui.blank();

        ui.spin('ödeme ekranı açılıyor...');
        try {
            await this.client.surface();
            ui.spinOk('Ödeme ekranı açıldı — sepetini tarayıcıdan tamamla.');
        } catch (e) {
            ui.spinFail('Tarayıcı açılamadı; Passo\'yu kendi tarayıcından açıp sepetini kontrol et.');
        }

        ui.blank();
        ui.hint('Ödemeni bitirdikten sonra buraya dön.');
        await ui.pause('bitirdiysen ENTER...');
    }

    // ── kayıtlı plan ────────────────────────────────────

    _savedPlan() {
        const eventId = this.settings.get('eventId');
        const team = this.settings.get('team');
        const targetTime = this.settings.get('targetTime');
        if (!eventId && !team) return null;

        return {
            eventId, team, targetTime,
            seats: this.settings.get('seats') || 1,
            label: `${team || '#' + eventId}${targetTime ? ' · ' + targetTime : ''}`,
        };
    }

    async runSavedPlan() {
        const plan = this._savedPlan();
        if (!plan) return;

        ui.title('KAYITLI PLAN');
        ui.box(
            `${chalk.gray('Maç      ')} ${chalk.white.bold(plan.team || '#' + plan.eventId)}\n` +
            `${chalk.gray('Zaman    ')} ${chalk.white.bold(plan.targetTime || 'belirtilmemiş')}\n` +
            `${chalk.gray('Bilet    ')} ${chalk.white.bold(plan.seats + ' adet')}`,
            { color: 'cyan' }
        );
        ui.blank();

        const what = await ui.menu('Bu planla ne yapalım?', [
            { name: '▶️   Çalıştır', value: 'go' },
            { name: '🕐  Saati değiştirip çalıştır', value: 'time' },
            { name: '🗑   Planı sil', value: 'delete' },
            { name: '←   Geri', value: BACK },
        ]);

        if (what === BACK) return;

        if (what === 'delete') {
            this.settings.save({ eventId: '', team: '', targetTime: '' });
            ui.ok('Plan silindi.');
            return;
        }

        const connected = await this.ensureConnected();
        if (!connected) return;

        let at = null;
        if (what === 'time') {
            at = await this.pickTime();
            if (at === BACK) return;
        } else if (plan.targetTime) {
            const parsed = TimeUtils.resolveTarget(plan.targetTime, this.client.now());
            at = parsed ? parsed.moment : null;

            if (at && at.isBefore(this.client.now())) {
                ui.warn(`Kayıtlı saat (${plan.targetTime}) geçmişte kalmış.`);
                const fix = await ui.menu('Ne yapalım?', [
                    { name: '🕐  Yeni saat gireyim', value: 'time' },
                    { name: '🚀  Hemen denesin', value: 'now' },
                    { name: '←   Geri', value: BACK },
                ]);
                if (fix === BACK) return;
                if (fix === 'now') at = null;
                if (fix === 'time') {
                    at = await this.pickTime();
                    if (at === BACK) return;
                }
            }
        }

        await this.execute({
            event: { id: plan.eventId, name: plan.team || `#${plan.eventId}` },
            at,
            seats: plan.seats,
            dryRun: false,
        });
    }

    // ── diğer ekranlar ──────────────────────────────────

    async browseEvents() {
        const connected = await this.ensureConnected();
        if (!connected) return;

        const event = await this.pickEvent();
        if (event === BACK) return;

        ui.blank();
        ui.box(
            `${chalk.gray('Maç        ')} ${chalk.white.bold(event.name)}\n` +
            `${chalk.gray('Maç günü   ')} ${chalk.white(this._eventDate(event) || '—')}\n` +
            `${chalk.gray('Maç no     ')} ${chalk.white(event.id)}`,
            { color: 'cyan' }
        );
        ui.blank();

        const what = await ui.menu('Ne yapalım?', [
            { name: '🎫  Bu maça bilet al', value: 'buy' },
            { name: '💺  Kategori ve fiyatlara bak', value: 'cats' },
            { name: '←   Geri', value: BACK },
        ]);

        if (what === BACK) return;

        if (what === 'cats') {
            ui.spin('kategoriler getiriliyor...');
            try {
                const cats = await this.client.listCategories(event.id);
                ui.spinOk(`${cats.length} kategori bulundu.`);
                ui.blank();
                if (cats.length === 0) {
                    ui.hint('Bu maç için satış henüz açılmamış olabilir.');
                } else {
                    cats.forEach(c => ui.say(
                        `${chalk.white(String(c.name || c.id).padEnd(28))} ` +
                        `${chalk.gray(c.price ? '₺' + c.price : '—')}` +
                        `${c.available !== undefined ? chalk.gray(`  ${c.available} yer`) : ''}`
                    ));
                }
            } catch (err) {
                ui.spinFail('kategoriler alınamadı.');
                await this._showError(err);
            }
            ui.blank();
            await ui.pause();
            return;
        }

        await this.buyFlow({ event });
    }

    async accountScreen() {
        const connected = await this.ensureConnected();
        if (!connected) return;

        const st = this.client.status();
        const left = st.token.secondsLeft;

        ui.blank();
        ui.box(
            `${chalk.gray('Giriş        ')} ${chalk.green('yapılmış')}\n` +
            `${chalk.gray('Kullanıcı no ')} ${chalk.white(st.userId ?? '—')}\n` +
            `${chalk.gray('Oturum ömrü  ')} ${left === null ? chalk.gray('bilinmiyor')
                : left > 0 ? chalk[left < 600 ? 'yellow' : 'green'](TimeUtils.humanize(left * 1000))
                : chalk.red('doldu')}\n` +
            `${chalk.gray('Saat         ')} ${chalk.white(st.clockOffsetMs ? `${st.clockOffsetMs} ms düzeltildi` : 'doğru')}`,
            { color: 'green', title: chalk.green.bold(' HESABIM ') }
        );
        ui.blank();

        const what = await ui.menu('Ne yapalım?', [
            { name: '🌐  Tarayıcıyı ekrana getir', value: 'browser', hint: '— sepetini kontrol etmek için' },
            { name: '←   Geri', value: BACK },
        ]);

        if (what === 'browser') {
            ui.spin('tarayıcı açılıyor...');
            try {
                await this.client.surface();
                ui.spinOk('Tarayıcı açıldı.');
                await ui.pause('işin bitince ENTER...');
            } catch (e) {
                ui.spinFail('tarayıcı açılamadı.');
            }
        }
    }

    async settingsScreen() {
        while (true) {
            const s = this.settings;
            ui.blank();

            const what = await ui.menu('Ayarlar', [
                { name: `🎟   Varsayılan bilet adedi`, value: 'seats', hint: `— şu an ${s.get('seats')}` },
                { name: `⏱   Satış sonrası deneme süresi`, value: 'deadline', hint: `— şu an ${Math.round(s.get('deadlineSec') / 60)} dk` },
                { name: `🕐  Saat düzeltmesi`, value: 'clock', hint: `— ${s.get('clockSync') ? 'açık' : 'kapalı'}` },
                ui.separator(),
                { name: '📄  Ayar dosyasını göster', value: 'file' },
                { name: '←   Geri', value: BACK },
            ]);

            if (what === BACK) return;

            if (what === 'seats') {
                const n = await ui.text('Kaç bilet? (1-10)', {
                    default: String(s.get('seats')),
                    validate: v => (/^\d+$/.test(v.trim()) && +v > 0 && +v <= 10) || '1 ile 10 arasında bir sayı gir.',
                });
                s.save({ seats: parseInt(n, 10) });
                ui.ok('Kaydedildi.');
            }

            if (what === 'deadline') {
                const n = await ui.text('Satış saatinden sonra kaç dakika denesin? (1-30)', {
                    default: String(Math.round(s.get('deadlineSec') / 60)),
                    validate: v => (/^\d+$/.test(v.trim()) && +v > 0 && +v <= 30) || '1 ile 30 arasında bir sayı gir.',
                });
                s.save({ deadlineSec: parseInt(n, 10) * 60 });
                ui.ok('Kaydedildi.');
            }

            if (what === 'clock') {
                const on = await ui.confirm('Bilgisayarının saatini Passo sunucusuna göre düzelteyim mi?', s.get('clockSync'));
                s.save({ clockSync: on });
                ui.ok('Kaydedildi.');
            }

            if (what === 'file') {
                ui.blank();
                ui.hint(s.file);
                ui.blank();
                await ui.pause();
            }

            this.client.options = { ...this.client.options, ...this.settings.all() };
        }
    }

    async expertConsole() {
        ui.blank();
        ui.hint('Gelişmiş konsol açılıyor — komut listesi için "yardım" yaz.');
        await this.client.close();

        const PassoConsole = require('../console/PassoConsole');
        new PassoConsole().start();
    }

    // ── ortak ───────────────────────────────────────────

    async _showError(err) {
        const code = err instanceof PassoError ? err.code : 'GENERIC';
        ui.blank();

        const messages = {
            AUTH_REQUIRED: [
                'Passo oturumun kapanmış.',
                'Ana menüden "Hesabım" ile tekrar giriş yapabilirsin.',
            ],
            TARGET_NOT_FOUND: [
                'Bu isimle bir maç bulunamadı.',
                'Maç adını farklı yazmayı ya da listeden seçmeyi dene.',
            ],
            NO_STOCK: [
                'Bilet bulunamadı — kategorilerin hepsi doluydu.',
                'Satış devam ediyorsa tekrar deneyebilirsin.',
            ],
            TIMEOUT: [
                'Süre doldu, bilet alınamadı.',
                'Biletler tükenmiş ya da satış açılmamış olabilir.',
            ],
            BROWSER: [
                'Tarayıcı açılamadı.',
                'Programın başka bir kopyası açıksa kapat ve tekrar dene.',
            ],
            API: [
                'Passo sunucusuna ulaşılamadı.',
                'İnternet bağlantını kontrol edip tekrar dene.',
            ],
            USAGE: [err.message, ''],
        };

        const [line1, line2] = messages[code] || [
            'Beklenmedik bir sorun çıktı.',
            err.message || String(err),
        ];

        ui.errorBox(`${line1}${line2 ? '\n' + chalk.gray(line2) : ''}`, ' SORUN ');
        ui.blank();
    }

    async _farewell() {
        ui.countdownClear();
        ui.spinStop();
        try { await this.client.close(); } catch (e) { /* yoksay */ }
        ui.blank();
        ui.hint('görüşürüz.');
    }
}

module.exports = Wizard;
