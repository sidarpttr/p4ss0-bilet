const chalk = require('chalk');
const TimeUtils = require('../utils/TimeUtils');

const LEVEL_TAG = {
    info:    chalk.blue('[*]'),
    success: chalk.green('[+]'),
    warn:    chalk.yellow('[!]'),
    error:   chalk.red('[-]'),
};

/**
 * CLI çıktısı.
 *   insan modu → ilerleme stderr'e, veri stdout'a
 *   --json     → günlükler stderr'e JSONL, sonuç stdout'a tek JSON
 * Böylece `passo al --json | jq` ve `passo al 2>/dev/null` temiz çalışır.
 */
class Reporter {
    constructor({ json = false, quiet = false, color = true } = {}) {
        this.json = json;
        this.quiet = quiet;
        if (!color) chalk.level = 0;
        this.tty = process.stderr.isTTY && !json;
        this._lastTick = 0;
        this._dirty = false;
    }

    _stamp() {
        return chalk.gray(new Date().toTimeString().slice(0, 8));
    }

    log(entry) {
        const { level = 'info', code = '', message = '' } = entry;

        if (this.json) {
            process.stderr.write(JSON.stringify({ t: new Date().toISOString(), level, code, message }) + '\n');
            return;
        }
        if (this.quiet && level !== 'error' && level !== 'warn') return;

        this._clearTick();
        process.stderr.write(`${this._stamp()} ${LEVEL_TAG[level] || LEVEL_TAG.info} ${message}\n`);
    }

    phase(entry) {
        const titles = {
            connect:   'bağlantı kuruluyor',
            login:     'giriş bekleniyor',
            wait:      'satış saati bekleniyor',
            warmup:    'warm-up',
            countdown: 'geri sayım',
            fire:      'SATIŞ BAŞLADI',
            acquire:   'bilet düşürülüyor',
        };
        const title = titles[entry.phase] || entry.phase;

        if (this.json) {
            process.stderr.write(JSON.stringify({ t: new Date().toISOString(), phase: entry.phase, ...entry }) + '\n');
            return;
        }
        if (this.quiet) return;

        this._clearTick();
        const at = entry.at && typeof entry.at === 'string' ? ` ${chalk.white(entry.at)}` : '';
        process.stderr.write(`${this._stamp()} ${chalk.cyan('›')} ${chalk.white.bold(title)}${at}\n`);
    }

    tick(entry) {
        if (this.json || this.quiet) return;
        const remaining = Math.max(0, entry.remainingMs || 0);

        if (!this.tty) {
            // TTY yoksa (log dosyası, cron) her 30 saniyede bir satır
            if (Date.now() - this._lastTick < 30000) return;
            this._lastTick = Date.now();
            process.stderr.write(`${this._stamp()} ${LEVEL_TAG.info} kalan: ${TimeUtils.humanize(remaining)}\n`);
            return;
        }

        if (Date.now() - this._lastTick < 100) return;
        this._lastTick = Date.now();
        this._dirty = true;

        const label = entry.phase === 'login' ? 'giriş için kalan süre' : 'satışa kalan';
        const text = remaining > 10000
            ? TimeUtils.humanize(remaining)
            : (remaining / 1000).toFixed(1) + 'sn';

        process.stderr.clearLine(0);
        process.stderr.cursorTo(0);
        process.stderr.write(`  ${chalk.yellow('[!]')} ${label}: ${chalk.white.bold(text)}`);
    }

    _clearTick() {
        if (!this._dirty || !this.tty) return;
        process.stderr.clearLine(0);
        process.stderr.cursorTo(0);
        this._dirty = false;
    }

    /** Komutun asıl çıktısı — stdout. */
    out(text) {
        this._clearTick();
        process.stdout.write(text + '\n');
    }

    /** Nihai sonuç: json modunda tek satır JSON, insan modunda özet. */
    result(obj, humanLines) {
        this._clearTick();
        if (this.json) {
            process.stdout.write(JSON.stringify(obj) + '\n');
            return;
        }
        if (humanLines) process.stdout.write(humanLines + '\n');
    }

    fail(err) {
        this._clearTick();
        const code = err.code || 'GENERIC';
        if (this.json) {
            process.stdout.write(JSON.stringify({ ok: false, error: code, message: err.message, ...(err.details || {}) }) + '\n');
            return;
        }
        process.stderr.write(`${this._stamp()} ${LEVEL_TAG.error} ${chalk.red(err.message)}\n`);
    }

    /** Basit hizalı tablo (stdout). */
    table(headers, rows) {
        if (this.json) return;
        const widths = headers.map((h, i) =>
            Math.max(String(h).length, ...rows.map(r => String(r[i] ?? '').length)));

        const line = (cells, fn = (s) => s) =>
            '  ' + cells.map((c, i) => fn(String(c ?? '').padEnd(widths[i]))).join('  ');

        this.out(line(headers, s => chalk.white.bold(s)));
        this.out('  ' + chalk.gray(widths.map(w => '─'.repeat(w)).join('  ')));
        rows.forEach(r => this.out(line(r)));
    }
}

module.exports = Reporter;
