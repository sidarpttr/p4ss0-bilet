const chalk = require('chalk');
const boxen = require('boxen');
const ora = require('ora');
const logUpdate = require('log-update');

class Printer {
    static _spinner = null;

    // ── BANNER ──────────────────────────────────────────

    static banner(bannerManager) {
        console.log('');

        let artText;
        if (bannerManager) {
            artText = bannerManager.getRandomBanner();
        } else {
            artText = chalk.red.bold('   PASSO');
        }

        console.log(artText);

        const subtitle = chalk.gray('  bilet düşürme aracı — v2.0');
        console.log(subtitle);
        console.log('');

        console.log(boxen(
            chalk.cyan('1.') + chalk.white(' bağlan') + chalk.gray('    → passo hesabına giriş yap\n') +
            chalk.cyan('2.') + chalk.white(' ayarla') + chalk.gray('    → hedef takım/maç ve saat belirle\n') +
            chalk.cyan('3.') + chalk.white(' başlat') + chalk.gray('    → atış sistemini devreye sok'),
            {
                padding: { top: 0, bottom: 0, left: 1, right: 1 },
                borderStyle: 'round',
                borderColor: 'gray',
                title: chalk.white.bold(' hızlı başlangıç '),
                titleAlignment: 'left',
            }
        ));

        console.log(chalk.gray(`  tarayıcı: puppeteer | bypass: cloudflare | ${chalk.white('yardım')} yazarak listeleyin`));
        console.log('');
    }

    // ── MESAJLAR ────────────────────────────────────────

    static info(msg) {
        console.log(`${chalk.blue('[*]')} ${msg}`);
    }

    static success(msg) {
        console.log(`${chalk.green('[+]')} ${msg}`);
    }

    static error(msg) {
        console.log(`${chalk.red('[-]')} ${msg}`);
    }

    static warning(msg) {
        console.log(`${chalk.yellow('[!]')} ${msg}`);
    }

    static critical(msg) {
        console.log(`${chalk.greenBright.bold('[+]')} ${chalk.greenBright.bold(msg)}`);
    }

    static input(msg) {
        console.log(`${chalk.cyan('[>]')} ${msg}`);
    }

    static raw(msg) {
        console.log(msg);
    }

    static newline() {
        console.log('');
    }

    // ── DIVIDER ─────────────────────────────────────────

    static divider(color = 'gray') {
        const line = '─'.repeat(50);
        const fn = chalk[color] || chalk.gray;
        console.log(`  ${fn(line)}`);
    }

    // ── BOX ─────────────────────────────────────────────

    static box(content, options = {}) {
        const {
            borderColor = 'cyan',
            title = '',
            padding = { top: 0, bottom: 0, left: 1, right: 1 },
            type = 'round',
        } = options;

        const opts = {
            padding,
            borderStyle: type,
            borderColor,
        };
        if (title) {
            opts.title = ` ${title} `;
            opts.titleAlignment = 'left';
        }

        console.log(boxen(content, opts));
    }

    static successBox(content, title = '') {
        Printer.box(chalk.green(content), {
            borderColor: 'green',
            title: title ? chalk.green.bold(title) : '',
        });
    }

    static errorBox(content, title = '') {
        Printer.box(chalk.red(content), {
            borderColor: 'red',
            title: title ? chalk.red.bold(title) : '',
        });
    }

    static warningBox(content, title = '') {
        Printer.box(chalk.yellow(content), {
            borderColor: 'yellow',
            title: title ? chalk.yellow.bold(title) : '',
        });
    }

    // ── KEY-VALUE ───────────────────────────────────────

    static keyValue(pairs, labelWidth = 16) {
        pairs.forEach(([key, val]) => {
            const label = chalk.gray(String(key).padEnd(labelWidth));
            console.log(`  ${label} ${val}`);
        });
    }

    // ── SPINNER ─────────────────────────────────────────

    static spin(msg) {
        if (Printer._spinner) {
            Printer._spinner.text = msg;
            return Printer._spinner;
        }
        Printer._spinner = ora({
            text: msg,
            color: 'cyan',
            spinner: 'dots',
            indent: 2,
        }).start();
        return Printer._spinner;
    }

    static spinSuccess(msg) {
        if (Printer._spinner) {
            Printer._spinner.succeed(msg);
            Printer._spinner = null;
        }
    }

    static spinFail(msg) {
        if (Printer._spinner) {
            Printer._spinner.fail(msg);
            Printer._spinner = null;
        }
    }

    static spinStop() {
        if (Printer._spinner) {
            Printer._spinner.stop();
            Printer._spinner = null;
        }
    }

    // ── STEP (numaralı adım) ────────────────────────────

    static step(current, total, msg) {
        const tag = chalk.cyan(`[${current}/${total}]`);
        console.log(`  ${tag} ${msg}`);
    }

    // ── TABLE ───────────────────────────────────────────

    static table(title, headers, rows) {
        const colWidths = headers.map((h, i) => {
            const maxRow = rows.reduce((max, row) => {
                const val = String(row[i] || '');
                return val.length > max ? val.length : max;
            }, 0);
            return Math.max(h.length, maxRow) + 2;
        });

        Printer.newline();
        if (title) {
            console.log(`  ${chalk.cyan.bold(title)}`);
        }

        const buildLine = (left, mid, right, fill) => {
            let res = '  ' + chalk.gray(left);
            colWidths.forEach((w, i) => {
                res += chalk.gray(fill.repeat(w));
                if (i < colWidths.length - 1) res += chalk.gray(mid);
            });
            res += chalk.gray(right);
            return res;
        };

        console.log(buildLine('╭', '┬', '╮', '─'));

        let headerLine = '  ' + chalk.gray('│');
        headers.forEach((h, i) => {
            const padded = ` ${h} `.padEnd(colWidths[i]);
            headerLine += chalk.white.bold(padded) + chalk.gray('│');
        });
        console.log(headerLine);

        if (rows.length > 0) {
            console.log(buildLine('├', '┼', '┤', '─'));
            rows.forEach((row) => {
                let line = '  ' + chalk.gray('│');
                row.forEach((cell, i) => {
                    const val = String(cell || '');
                    const padded = ` ${val} `.padEnd(colWidths[i]);
                    line += padded + chalk.gray('│');
                });
                console.log(line);
            });
        }

        console.log(buildLine('╰', '┴', '╯', '─'));
        Printer.newline();
    }

    static optionsTable(options, definitions) {
        const rows = definitions.map(def => {
            const current = options[def.name] !== undefined ? String(options[def.name]) : '';
            const display = current.length > 40 ? current.substring(0, 37) + '...' : current;
            return [def.name, display, def.required ? 'yes' : 'no', def.description];
        });

        Printer.table(
            'Modül Ayarları',
            ['Name', 'Current Setting', 'Required', 'Description'],
            rows
        );
    }

    // ── COUNTDOWN ───────────────────────────────────────

    static countdown(label, seconds) {
        const total = 60;
        const elapsed = Math.max(0, total - seconds);
        const barLen = 30;
        const filled = Math.round((elapsed / total) * barLen);
        const empty = barLen - filled;
        const bar = chalk.cyan('█'.repeat(filled)) + chalk.gray('░'.repeat(empty));

        logUpdate(
            `  ${chalk.yellow('[!]')} ${label}: ${chalk.white.bold(seconds + 's')}  ${bar}`
        );
    }

    static countdownClear() {
        logUpdate.clear();
    }
}

module.exports = Printer;
