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

        let content =
            `  Bağlantı     ${connStr}\n` +
            `  User ID      ${userId}\n` +
            `  Basket ID    ${basketId}\n` +
            `  Tarayıcı     ${browserStr}`;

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
