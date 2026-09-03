const chalk = require('chalk');
const moment = require('moment');

const { parse } = require('./args');
const Reporter = require('./reporter');
const Settings = require('../config/Settings');
const PassoClient = require('../core/PassoClient');
const TimeUtils = require('../utils/TimeUtils');
const { PassoError, EXIT_CODES } = require('../core/errors');
const pkg = require('../../package.json');

const COMMANDS = {
    'yardım': 'help', 'yardim': 'help', 'help': 'help',
    'giriş': 'login', 'giris': 'login', 'login': 'login',
    'durum': 'status', 'status': 'status',
    'maçlar': 'events', 'maclar': 'events', 'events': 'events', 'maç': 'events',
    'kategoriler': 'categories', 'kategori': 'categories', 'categories': 'categories', 'cats': 'categories',
    'al': 'run', 'başlat': 'run', 'baslat': 'run', 'run': 'run',
    'ayar': 'config', 'ayarlar': 'config', 'config': 'config',
    'tarayıcı': 'browser', 'tarayici': 'browser', 'browser': 'browser',
    'konsol': 'console', 'console': 'console',
    'sihirbaz': 'wizard', 'wizard': 'wizard', 'asistan': 'wizard',
};

const HELP = `
${chalk.red.bold('passo')} ${chalk.gray('— passo bilet istemcisi v' + pkg.version)}

${chalk.white.bold('KULLANIM')}
  passo <komut> [seçenekler]
  passo                      ${chalk.gray('argümansız → adım adım bilet alma asistanı')}

${chalk.white.bold('KOMUTLAR')}
  giriş                      tarayıcıyı aç, Passo'ya giriş yap (oturum profile kaydedilir)
  durum                      oturum, token ömrü ve saat sapmasını göster
  maçlar    [--search <ad>]  etkinlikleri listele
  kategoriler --event <id>   etkinliğin kategori/fiyat listesi
  al        <hedef> <zaman>  bileti düşür (asıl komut)
  tarayıcı                   satın almayı tamamlamak için tarayıcıyı aç
  ayar      [anahtar] [değer] ayarları göster / kalıcı olarak değiştir
  sihirbaz                   adım adım asistan (argümansız çalıştırmayla aynı)
  konsol                     komut yazılan gelişmiş konsol

${chalk.white.bold('"al" SEÇENEKLERİ')}
  -e, --event <id>           hedef etkinlik id (en hızlısı, arama yapmaz)
  -t, --team <ad>            takım/etkinlik adıyla ara (Türkçe karakter duyarsız)
  -a, --at <zaman>           satış saati: "17.05.2026 12:00:00" | "17.05.2026 12:00" | "12:00"
      --in <süre>            şu andan itibaren: 90s | 5m | 2h
      --now                  beklemeden hemen dene
  -s, --seats <n>            bilet adedi (varsayılan 1)
      --deadline <süre>      T-0 sonrası kaç süre denensin (varsayılan 120s)
      --warmup <süre>        warm-up penceresi (varsayılan 60s)
      --heartbeat <süre>     beklemede token tazeleme aralığı (varsayılan 120s)
  -n, --dry-run              prova: blok bulmaya kadar gider, sepete EKLEMEZ
      --keep-open            başarıdan sonra tarayıcıyı ekranda tut (TTY'de varsayılan)
      --save                 verilen hedef/zaman/adedi ayar dosyasına yaz

${chalk.white.bold('GENEL SEÇENEKLER')}
  -c, --config <yol>         ayar dosyası (vars: data/settings.json, PASSO_CONFIG)
      --profile <yol>        chrome profil dizini
      --chrome <yol>         chrome çalıştırılabilir yolu
      --genre <id>           passo genre id (vars: 4615 / futbol)
      --headless             gerçek headless (cloudflare riski yüksek)
      --no-clock-sync        sunucu saati kalibrasyonunu kapat
  -j, --json                 makine okunur çıktı (sonuç stdout, günlük stderr)
  -q, --quiet                sadece uyarı/hata
      --no-color             renksiz çıktı
  -h, --help                 bu yardım      -V, --version   sürüm

${chalk.white.bold('ÖRNEKLER')}
  passo giriş
  passo maçlar --search trabzon
  passo al --event 11711234 --at "17.05.2026 12:00:00" --seats 2
  passo al --team "Trabzonspor" --at 12:00 --dry-run
  passo al --event 11711234 --in 45s --json --quiet
  passo ayar seats 2

${chalk.white.bold('ÇIKIŞ KODLARI')}
  0 başarılı · 2 kullanım · 3 giriş gerekli · 4 hedef yok · 5 stok yok
  6 iptal · 7 zaman aşımı · 8 tarayıcı · 9 api
`;

// ── yardımcılar ─────────────────────────────────────────

function durationSec(flags, key, fallbackKey) {
    if (flags[key] === undefined) return undefined;
    const ms = TimeUtils.parseDuration(flags[key]);
    if (ms === null) throw new PassoError('USAGE', `--${key} için geçersiz süre: ${flags[key]} (örn: 90s, 5m)`);
    return Math.round(ms / 1000);
}

function settingsFrom(flags) {
    const overrides = {
        eventId:      flags.event,
        team:         flags.team,
        seats:        flags.seats,
        genreId:      flags.genre,
        chromePath:   flags.chrome,
        profileDir:   flags.profile,
        warmupSec:    durationSec(flags, 'warmup'),
        heartbeatSec: durationSec(flags, 'heartbeat'),
        deadlineSec:  durationSec(flags, 'deadline'),
        loginTimeoutSec: durationSec(flags, 'login-timeout'),
    };

    if (flags.headless === true) overrides.headless = true;
    if (flags.headful === true) overrides.headless = false;
    if (flags['clock-sync'] === false) overrides.clockSync = false;

    return Settings.load(flags.config, overrides);
}

function attach(client, reporter) {
    client.on('log', e => reporter.log(e));
    client.on('phase', e => reporter.phase(e));
    client.on('tick', e => reporter.tick(e));
}

function installSignals(controller, reporter) {
    let hits = 0;
    const onSig = () => {
        hits++;
        if (hits === 1) {
            reporter.log({ level: 'warn', code: 'abort', message: 'iptal ediliyor... (tekrar Ctrl+C ile zorla çık)' });
            controller.abort();
        } else {
            process.exit(128 + 2);
        }
    };
    process.on('SIGINT', onSig);
    process.on('SIGTERM', onSig);
}

async function askEnter(question) {
    if (!process.stdin.isTTY) return;
    const readline = require('readline');
    const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
    await new Promise(res => rl.question(question, () => { rl.close(); res(); }));
}

function resolveTargetTime(flags, settings, client) {
    if (flags.now) return null;

    if (flags.in !== undefined) {
        const ms = TimeUtils.parseDuration(flags.in);
        if (ms === null) throw new PassoError('USAGE', `--in için geçersiz süre: ${flags.in}`);
        return client.now().add(ms, 'milliseconds');
    }

    const raw = flags.at || settings.get('targetTime');
    if (!raw) {
        throw new PassoError('USAGE',
            'zaman yok: --at "17.05.2026 12:00:00" | --in 5m | --now seçeneklerinden birini ver.');
    }

    const parsed = TimeUtils.resolveTarget(raw, client.now());
    if (!parsed) {
        throw new PassoError('USAGE',
            `geçersiz zaman: "${raw}" (kabul edilen: "DD.MM.YYYY HH:mm:ss", "DD.MM.YYYY HH:mm", "HH:mm")`);
    }
    return parsed.moment;
}

// ── komutlar ────────────────────────────────────────────

async function cmdLogin(flags, settings, reporter) {
    const client = new PassoClient(settings.all());
    attach(client, reporter);
    const ac = new AbortController();
    installSignals(ac, reporter);

    try {
        await client.connect({ interactive: true, signal: ac.signal });
        const st = client.status();

        reporter.result(
            { ok: true, ...st },
            `${chalk.green('[+]')} giriş tamam — User ID ${chalk.white(st.userId)}` +
            (st.token.secondsLeft !== null ? `, token ömrü ${TimeUtils.humanize(st.token.secondsLeft * 1000)}` : '')
        );

        if (flags['keep-open']) {
            await client.surface();
            await askEnter('  tarayıcıyı kapatmak için ENTER... ');
        }
        return EXIT_CODES.OK;
    } finally {
        await client.close();
    }
}

async function cmdStatus(flags, settings, reporter) {
    const client = new PassoClient(settings.all());
    attach(client, reporter);

    try {
        await client.connect({ interactive: false });
        const st = client.status();
        const left = st.token.secondsLeft;

        reporter.result(st,
            `  ${chalk.gray('Bağlantı ')}  ${chalk.green('● bağlı')}\n` +
            `  ${chalk.gray('User ID  ')}  ${chalk.white(st.userId ?? '—')}\n` +
            `  ${chalk.gray('Basket ID')}  ${chalk.white(st.basketId ?? '—')}\n` +
            `  ${chalk.gray('Token    ')}  ${left === null ? chalk.gray('ömrü okunamadı')
                : left > 0 ? chalk[left < 600 ? 'yellow' : 'green'](`${TimeUtils.humanize(left * 1000)} kaldı`)
                : chalk.red('ÖLDÜ')}\n` +
            `  ${chalk.gray('Saat     ')}  ${chalk.white(st.clockOffsetMs ? `${st.clockOffsetMs}ms düzeltme` : 'senkron')}\n` +
            `  ${chalk.gray('Profil   ')}  ${chalk.white(settings.get('profileDir'))}`
        );
        return EXIT_CODES.OK;
    } finally {
        await client.close();
    }
}

async function cmdEvents(flags, settings, reporter) {
    const client = new PassoClient(settings.all());
    attach(client, reporter);

    try {
        await client.connect({ interactive: false });
        const limit = parseInt(flags.limit, 10) || 50;
        const events = await client.listEvents({
            query: flags.search || flags.team || '',
            limit,
        });

        if (events.length === 0) {
            reporter.result({ ok: true, count: 0, events: [] }, `${chalk.yellow('[!]')} eşleşen etkinlik yok.`);
            return EXIT_CODES.OK;
        }

        reporter.result({ ok: true, count: events.length, events: events.map(({ raw, ...e }) => e) }, null);
        reporter.table(
            ['#', 'EVENT ID', 'MAÇ', 'TARİH'],
            events.map((e, i) => [i + 1, e.id, e.name, String(e.date).slice(0, 16)])
        );
        if (!flags.json) {
            reporter.out('');
            reporter.out(chalk.gray(`  passo al --event <EVENT ID> --at "GG.AA.YYYY SS:dd"`));
        }
        return EXIT_CODES.OK;
    } finally {
        await client.close();
    }
}

async function cmdCategories(flags, settings, reporter) {
    const eventId = flags.event || settings.get('eventId');
    if (!eventId) throw new PassoError('USAGE', '--event <id> gerekli.');

    const client = new PassoClient(settings.all());
    attach(client, reporter);

    try {
        await client.connect({ interactive: false });
        const cats = await client.listCategories(eventId);

        reporter.result(
            { ok: true, eventId: String(eventId), count: cats.length, categories: cats.map(({ raw, ...c }) => c) },
            null
        );
        reporter.table(
            ['#', 'ID', 'KATEGORİ', 'FİYAT', 'MÜSAİT'],
            cats.map((c, i) => [i + 1, c.id, c.name, c.price ? `₺${c.price}` : '—', c.available ?? '?'])
        );
        return EXIT_CODES.OK;
    } finally {
        await client.close();
    }
}

async function cmdRun(flags, settings, reporter) {
    const client = new PassoClient(settings.all());
    attach(client, reporter);
    const ac = new AbortController();
    installSignals(ac, reporter);

    const eventId = flags.event || settings.get('eventId');
    const team = flags.team || settings.get('team');
    const seats = parseInt(flags.seats || settings.get('seats'), 10) || 1;
    const dryRun = !!flags['dry-run'];

    if (!eventId && !team) {
        throw new PassoError('USAGE', 'hedef yok: --event <id> veya --team <ad> ver.');
    }

    const at = resolveTargetTime(flags, settings, client);

    if (flags.save) {
        settings.save({
            eventId: eventId || '',
            team: team || '',
            seats,
            targetTime: at ? at.format('DD.MM.YYYY HH:mm:ss') : '',
        });
        reporter.log({ level: 'info', code: 'config.saved', message: `ayarlar kaydedildi: ${settings.file}` });
    }

    reporter.log({
        level: 'info', code: 'plan',
        message: `hedef: ${eventId ? '#' + eventId : team} · ${seats} bilet · ` +
                 `${at ? at.format('DD.MM.YYYY HH:mm:ss') : 'hemen'}${dryRun ? ' · PROVA' : ''}`,
    });

    if (at && at.isBefore(client.now())) {
        reporter.log({ level: 'warn', code: 'time.past', message: 'verilen saat geçmişte kaldı, beklemeden atılacak.' });
    }

    try {
        await client.connect({ interactive: false, signal: ac.signal });

        const result = await client.run({
            eventId, team, at, seats, dryRun,
            signal: ac.signal,
            deadlineMs: settings.get('deadlineSec') * 1000,
            warmupSec: settings.get('warmupSec'),
            heartbeatSec: settings.get('heartbeatSec'),
        });

        const summary =
            `\n${chalk.greenBright.bold('  ✔ ' + (dryRun ? 'PROVA BAŞARILI' : 'SEPETE EKLENDİ'))}\n` +
            `  ${chalk.gray('Maç    ')} ${chalk.white(result.eventName || '#' + result.eventId)}\n` +
            `  ${chalk.gray('Kategori')} ${chalk.white(result.category?.name || result.seatCategoryId)}` +
            `${result.category?.price ? chalk.gray(` (₺${result.category.price})`) : ''}\n` +
            `  ${chalk.gray('Blok   ')} ${chalk.white(result.blockId)}\n` +
            `  ${chalk.gray('Bilet  ')} ${chalk.white(result.seats + ' adet')}\n` +
            `  ${chalk.gray('Süre   ')} ${chalk.white(result.elapsedMs + 'ms')} ${chalk.gray(`(${result.attempts} deneme)`)}\n` +
            (dryRun ? '' : `\n  ${chalk.yellowBright.bold('ÖDEME İÇİN 10 DAKİKAN VAR.')}\n`);

        reporter.result({ ok: true, ...result }, summary);
        if (!dryRun && !flags.json) process.stderr.write('\x07');

        const keepOpen = flags['keep-open'] !== undefined
            ? !!flags['keep-open']
            : (process.stdin.isTTY && !flags.json && !dryRun);

        if (keepOpen) {
            await client.surface();
            await askEnter('  ödemeyi tamamlayınca ENTER (tarayıcı kapanır)... ');
        } else if (!dryRun) {
            reporter.log({
                level: 'info', code: 'checkout',
                message: 'ödemeyi tamamlamak için: passo tarayıcı',
            });
        }

        return EXIT_CODES.OK;
    } finally {
        await client.close();
    }
}

async function cmdBrowser(flags, settings, reporter) {
    const client = new PassoClient(settings.all());
    attach(client, reporter);

    try {
        await client.connect({ interactive: false });
        await client.surface();
        reporter.log({ level: 'success', code: 'browser.open', message: 'tarayıcı açık — sepetini tamamlayabilirsin.' });
        await askEnter('  kapatmak için ENTER... ');
        return EXIT_CODES.OK;
    } finally {
        await client.close();
    }
}

async function cmdConfig(positionals, flags, settings, reporter) {
    const [key, ...rest] = positionals;

    if (!key) {
        const values = settings.all();
        reporter.result({ ok: true, file: settings.file, values }, null);
        if (!flags.json) {
            reporter.out(`  ${chalk.gray('dosya:')} ${chalk.white(settings.file)}${settings.fileExists ? '' : chalk.gray(' (henüz yok)')}`);
            reporter.out('');
            reporter.table(['ANAHTAR', 'DEĞER'], Settings.keys().map(k => [k, String(values[k])]));
        }
        return EXIT_CODES.OK;
    }

    if (!Settings.isKey(key)) {
        throw new PassoError('USAGE', `bilinmeyen ayar: ${key}\n  geçerli anahtarlar: ${Settings.keys().join(', ')}`);
    }

    if (rest.length === 0) {
        reporter.result({ ok: true, key, value: settings.get(key) }, `${settings.get(key)}`);
        return EXIT_CODES.OK;
    }

    settings.set(key, rest.join(' '));
    settings.save();
    reporter.result({ ok: true, key, value: settings.get(key), file: settings.file },
        `${chalk.green('[+]')} ${key} = ${chalk.white(settings.get(key))} ${chalk.gray('→ ' + settings.file)}`);
    return EXIT_CODES.OK;
}

async function startWizard(flags) {
    const Wizard = require('../wizard/Wizard');
    const settings = settingsFrom(flags);
    await new Wizard({ settings }).start();
}

// ── giriş noktası ───────────────────────────────────────

async function main(argv) {
    const { command, positionals, flags } = parse(argv);

    if (flags.color === false) chalk.level = 0;

    if (flags.version) { process.stdout.write(pkg.version + '\n'); return EXIT_CODES.OK; }
    if (flags.help && !command) { process.stdout.write(HELP + '\n'); return EXIT_CODES.OK; }

    // argümansız çağrı → adım adım bilet alma asistanı
    if (!command) {
        await startWizard(flags);
        return null;
    }

    const resolved = COMMANDS[String(command).toLowerCase()];
    if (!resolved) {
        process.stderr.write(chalk.red(`bilinmeyen komut: ${command}\n`));
        process.stderr.write(`komutlar: ${Object.keys(COMMANDS).filter((c, i, a) => a.indexOf(c) === i).join(', ')}\n`);
        process.stderr.write(`ayrıntı için: passo --help\n`);
        return EXIT_CODES.USAGE;
    }

    if (resolved === 'help' || flags.help) { process.stdout.write(HELP + '\n'); return EXIT_CODES.OK; }

    if (resolved === 'wizard') {
        await startWizard(flags);
        return null; // asistan kendi yaşam döngüsünü yönetir
    }

    if (resolved === 'console') {
        const PassoConsole = require('../console/PassoConsole');
        new PassoConsole().start();
        return null; // konsol kendi yaşam döngüsünü yönetir
    }

    const reporter = new Reporter({
        json: !!flags.json,
        quiet: !!flags.quiet,
        color: flags.color !== false,
    });

    let settings;
    try {
        settings = settingsFrom(flags);
        if (settings.fileError) {
            reporter.log({ level: 'warn', code: 'config.error', message: `ayar dosyası okunamadı: ${settings.fileError}` });
        }

        switch (resolved) {
            case 'login':      return await cmdLogin(flags, settings, reporter);
            case 'status':     return await cmdStatus(flags, settings, reporter);
            case 'events':     return await cmdEvents(flags, settings, reporter);
            case 'categories': return await cmdCategories(flags, settings, reporter);
            case 'run':        return await cmdRun(flags, settings, reporter);
            case 'browser':    return await cmdBrowser(flags, settings, reporter);
            case 'config':     return await cmdConfig(positionals, flags, settings, reporter);
        }
    } catch (err) {
        const perr = err instanceof PassoError ? err : new PassoError('GENERIC', err.message || String(err));
        reporter.fail(perr);

        if (perr.code === 'AUTH_REQUIRED' && !flags.json) {
            process.stderr.write(chalk.gray('  → bir kez giriş yap: ') + chalk.cyan('passo giriş') + '\n');
        }
        return perr.exitCode;
    }

    return EXIT_CODES.OK;
}

module.exports = { main, HELP, COMMANDS };
