const Printer = require('../Printer');
const chalk = require('chalk');

module.exports = {
    name: 'durum',
    aliases: ['status', 'session'],
    description: 'oturum ve bağlantı durumunu gösterir',
    usage: 'durum',

    execute(args, ctx) {
        const { session } = ctx;
        const s = session.session;

        const connStr = s.connected ? chalk.green('● bağlı') : chalk.red('○ bağlı değil');
        const userId = s.userId ? chalk.white(s.userId) : chalk.gray('—');
        const basketId = s.basketId ? chalk.white(s.basketId) : chalk.gray('—');
        const browserStr = s.browser ? chalk.green('aktif') : chalk.gray('kapalı');

        // token ömrü — zamanlama kurmadan önce görülmesi gereken en kritik satır
        const guard = session.tokenGuard;
        const exp = guard && guard.expiresAt();
        const left = guard && guard.secondsLeft();

        let tokenStr;
        if (!exp) {
            tokenStr = s.connected ? chalk.gray('ömrü okunamadı') : chalk.gray('—');
        } else if (left <= 0) {
            tokenStr = chalk.red(`ÖLDÜ (${exp.format('HH:mm:ss')})`);
        } else {
            const mins = Math.floor(left / 60);
            const color = left < 600 ? 'yellow' : 'green';
            tokenStr = chalk[color](`${exp.format('DD.MM HH:mm:ss')} (${mins} dk kaldı)`);
        }

        let content =
            `  Bağlantı     ${connStr}\n` +
            `  User ID      ${userId}\n` +
            `  Basket ID    ${basketId}\n` +
            `  Tarayıcı     ${browserStr}\n` +
            `  Token        ${tokenStr}`;

        if (guard && guard.swapCount > 0) {
            content += `\n  Token tazel. ${chalk.white(guard.swapCount)} kez`;
        }
        if (session.lastEventId) {
            content += `\n  Son Event    ${chalk.white(session.lastEventId)}`;
        }
        if (session.lastEvents) {
            content += `\n  Cached Maç   ${chalk.white(session.lastEvents.length)} adet`;
        }

        Printer.newline();
        Printer.box(content, {
            borderColor: s.connected ? 'green' : 'red',
            title: chalk.white.bold('OTURUM DURUMU'),
        });

        if (session.isReady()) {
            Printer.success(`tüm zorunlu değişkenler ayarlı. ${chalk.cyan('"başlat"')} ile başlatabilirsin.`);
        } else {
            const missing = session.getMissingRequired();
            Printer.warning(`eksik değişkenler: ${chalk.white(missing.join(', '))}`);
        }
        Printer.newline();
    }
};
