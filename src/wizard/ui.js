const chalk = require('chalk');
const boxen = require('boxen');
const inquirer = require('inquirer');
const logUpdate = require('log-update');
const readline = require('readline');
const ora = require('ora');

const BannerManager = require('../console/BannerManager');
const TimeUtils = require('../utils/TimeUtils');

const BACK = Symbol('geri');

/** Sihirbaz ekranları. Tek iş: teknik olmayan birinin anlayacağı çıktı. */
const ui = {
    BACK,

    clear() {
        if (process.stdout.isTTY) console.clear();
    },

    banner(subtitle = 'bilet alma asistanı') {
        let art;
        try {
            art = new BannerManager().getRandomBanner();
        } catch (e) {
            art = chalk.red.bold('   PASSO');
        }
        console.log('');
        console.log(art);
        console.log(chalk.gray(`  ${subtitle}`));
        console.log('');
    },

    /** "2/5 · MAÇ SEÇİMİ" gibi ilerleme başlığı — kullanıcı nerede olduğunu bilsin. */
    step(current, total, title) {
        console.log('');
        console.log(`  ${chalk.bgRed.white.bold(` ${current}/${total} `)} ${chalk.white.bold(title)}`);
        console.log(chalk.gray('  ' + '─'.repeat(48)));
    },

    title(text) {
        console.log('');
        console.log(`  ${chalk.white.bold(text)}`);
        console.log(chalk.gray('  ' + '─'.repeat(48)));
    },

    say(msg)     { console.log(`  ${msg}`); },
    hint(msg)    { console.log(chalk.gray(`  ${msg}`)); },
    ok(msg)      { console.log(`  ${chalk.green('✔')} ${msg}`); },
    info(msg)    { console.log(`  ${chalk.cyan('•')} ${msg}`); },
    warn(msg)    { console.log(`  ${chalk.yellow('!')} ${msg}`); },
    err(msg)     { console.log(`  ${chalk.red('✖')} ${msg}`); },
    blank()      { console.log(''); },

    box(content, { color = 'cyan', title = '' } = {}) {
        console.log(boxen(content, {
            padding: { top: 0, bottom: 0, left: 2, right: 2 },
            margin: { top: 0, bottom: 0, left: 2, right: 0 },
            borderStyle: 'round',
            borderColor: color,
            title: title || undefined,
            titleAlignment: 'left',
        }));
    },

    successBox(content, title) { ui.box(content, { color: 'green', title: chalk.green.bold(title) }); },
    errorBox(content, title)   { ui.box(content, { color: 'red',   title: chalk.red.bold(title) }); },
    warnBox(content, title)    { ui.box(content, { color: 'yellow', title: chalk.yellow.bold(title) }); },

    // ── sorular ─────────────────────────────────────────

    /**
     * Ok tuşlarıyla seçilen menü.
     * @param {Array} items  { name, value, hint? } | inquirer.Separator
     */
    async menu(message, items, { pageSize = 12 } = {}) {
        const choices = items.map(it => {
            if (it instanceof inquirer.Separator || it.type === 'separator') return it;
            return {
                name: it.hint ? `${it.name}  ${chalk.gray(it.hint)}` : it.name,
                value: it.value,
                short: it.short || (typeof it.name === 'string' ? it.name.replace(/^\S+\s/, '') : undefined),
            };
        });

        const { answer } = await inquirer.prompt([{
            type: 'list',
            name: 'answer',
            message: chalk.white(message),
            choices,
            pageSize,
            loop: false,
        }]);
        return answer;
    },

    async text(message, { validate, default: def, filter } = {}) {
        const { answer } = await inquirer.prompt([{
            type: 'input',
            name: 'answer',
            message: chalk.white(message),
            default: def,
            filter,
            validate,
        }]);
        return typeof answer === 'string' ? answer.trim() : answer;
    },

    async confirm(message, def = true) {
        const { answer } = await inquirer.prompt([{
            type: 'confirm',
            name: 'answer',
            message: chalk.white(message),
            default: def,
        }]);
        return answer;
    },

    async pause(message = 'devam etmek için ENTER...') {
        await inquirer.prompt([{ type: 'input', name: 'x', message: chalk.gray(message) }]);
    },

    separator(label = '') {
        return new inquirer.Separator(label ? chalk.gray(`── ${label} ──`) : ' ');
    },

    // ── spinner ─────────────────────────────────────────

    spin(text) {
        ui._spinner = ora({ text, color: 'cyan', indent: 2 }).start();
        return ui._spinner;
    },
    spinText(text) { if (ui._spinner) ui._spinner.text = text; },
    spinOk(text)   { if (ui._spinner) { ui._spinner.succeed(chalk.white(text)); ui._spinner = null; } },
    spinFail(text) { if (ui._spinner) { ui._spinner.fail(chalk.white(text)); ui._spinner = null; } },
    spinStop()     { if (ui._spinner) { ui._spinner.stop(); ui._spinner = null; } },

    // ── canlı geri sayım ────────────────────────────────

    countdown(remainingMs, note = '') {
        const total = Math.max(0, remainingMs);
        const text = total > 60_000
            ? TimeUtils.humanize(total)
            : (total / 1000).toFixed(1) + ' saniye';

        const urgent = total <= 10_000;
        const clock = urgent ? chalk.redBright.bold(text) : chalk.white.bold(text);

        logUpdate(
            `  ${chalk.yellow('⏳')} satışa kalan: ${clock}` +
            (note ? `\n  ${chalk.gray(note)}` : '') +
            `\n  ${chalk.gray('iptal etmek için Q')}`
        );
    },

    countdownClear() { logUpdate.clear(); logUpdate.done(); },

    /**
     * Bekleme sırasında Q / ESC / Ctrl+C ile iptal.
     * @returns {Function} dinleyiciyi kaldıran fonksiyon
     */
    onCancelKey(cb) {
        if (!process.stdin.isTTY) return () => {};

        readline.emitKeypressEvents(process.stdin);
        try { process.stdin.setRawMode(true); } catch (e) { return () => {}; }
        process.stdin.resume();

        const handler = (str, key) => {
            if (!key) return;
            if (key.name === 'q' || key.name === 'escape' || (key.ctrl && key.name === 'c')) cb();
        };
        process.stdin.on('keypress', handler);

        return () => {
            process.stdin.removeListener('keypress', handler);
            try { process.stdin.setRawMode(false); } catch (e) { /* yoksay */ }
            process.stdin.pause();
        };
    },
};

module.exports = ui;
