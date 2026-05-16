const Printer = require('../Printer');
const chalk = require('chalk');
const gradient = require('gradient-string');
const BannerManager = require('../BannerManager');

module.exports = {
    name: 'banner',
    aliases: [],
    description: 'banner yönetimi (listele, ekle, sil, renk)',
    usage: 'banner <listele|ekle|sil|renk|göster>',

    async execute(args, ctx) {
        const sub = (args[0] || '').toLowerCase();
        const bannerMgr = ctx.bannerManager;

        switch (sub) {
            case 'listele':
            case 'list':
                return _list(bannerMgr);

            case 'ekle':
            case 'add':
                return await _add(args.slice(1), ctx);

            case 'sil':
            case 'remove':
            case 'delete':
                return _remove(args.slice(1), bannerMgr);

            case 'renk':
            case 'color':
                return _setColor(args.slice(1), bannerMgr);

            case 'göster':
            case 'goster':
            case 'show':
                return _show(args.slice(1), bannerMgr);

            case 'renkler':
            case 'colors':
                return _showColors();
            case 'help':
                Printer.newline();
                Printer.box(
                    `  ${chalk.cyan('banner listele')}              kayıtlı bannerları listele\n` +
                    `  ${chalk.cyan('banner ekle <isim> [renk]')}   yeni banner ekle\n` +
                    `  ${chalk.cyan('banner sil <isim>')}           banner sil\n` +
                    `  ${chalk.cyan('banner renk <isim> <renk>')}   banner rengini değiştir\n` +
                    `  ${chalk.cyan('banner göster [isim]')}        belirli banneri göster\n` +
                    `  ${chalk.cyan('banner renkler')}              kullanılabilir renkleri göster`,
                    { borderColor: 'cyan', title: chalk.white.bold('BANNER KOMUTLARI') }
                );
                break;
            default:
                return _show([],bannerMgr);
        }
    }
};

function _list(bannerMgr) {
    const banners = bannerMgr.list();
    if (banners.length === 0) {
        Printer.warning('kayıtlı banner yok.');
        return;
    }

    Printer.table(
        'Kayıtlı Bannerlar',
        ['#', 'İsim', 'Renk', 'Satır'],
        banners.map((b, i) => [String(i + 1), b.name, b.color, String(b.lines)])
    );
}

async function _add(args, ctx) {
    const { bannerManager, console: pConsole } = ctx;
    const name = args[0];

    if (!name) {
        Printer.error(`kullanım: ${chalk.cyan('banner ekle <isim> [renk]')}`);
        return;
    }

    const color = args[1] || 'white';

    if (!BannerManager.getAvailableColors().includes(color)) {
        Printer.error(`geçersiz renk: ${chalk.white(color)}`);
        Printer.info(`${chalk.cyan('banner renkler')} ile kullanılabilir renkleri görebilirsin.`);
        return;
    }

    Printer.info('ASCII art\'ı yapıştır. bitirmek için boş satırda "BITTI" yaz:');
    Printer.newline();

    // çok satırlı giriş modu
    const lines = [];
    const rl = pConsole.rl;

    return new Promise((resolve) => {
        const oldPrompt = rl.getPrompt();
        rl.setPrompt(chalk.gray('  art › '));
        rl.prompt();

        const onLine = (line) => {
            if (line.trim().toUpperCase() === 'BITTI') {
                rl.removeListener('line', onLine);
                rl.setPrompt(oldPrompt);

                const art = lines.join('\n');
                if (art.trim().length === 0) {
                    Printer.error('boş banner eklenemez.');
                    resolve();
                    return;
                }

                bannerManager.add(name, art, color);
                Printer.success(`banner "${chalk.white(name)}" eklendi (renk: ${chalk.cyan(color)}, ${lines.length} satır).`);
                resolve();
                return;
            }
            lines.push(line);
            rl.setPrompt(chalk.gray('  art › '));
            rl.prompt();
        };

        rl.on('line', onLine);
    });
}

function _remove(args, bannerMgr) {
    const name = args[0];
    if (!name) {
        Printer.error(`kullanım: ${chalk.cyan('banner sil <isim>')}`);
        return;
    }

    if (bannerMgr.remove(name)) {
        Printer.success(`banner "${chalk.white(name)}" silindi.`);
    } else {
        Printer.error(`banner bulunamadı: ${chalk.white(name)}`);
    }
}

function _setColor(args, bannerMgr) {
    const name = args[0];
    const color = args[1];

    if (!name || !color) {
        Printer.error(`kullanım: ${chalk.cyan('banner renk <isim> <renk>')}`);
        Printer.info(`${chalk.cyan('banner renkler')} ile kullanılabilir renkleri görebilirsin.`);
        return;
    }

    if (!BannerManager.getAvailableColors().includes(color)) {
        Printer.error(`geçersiz renk: ${chalk.white(color)}`);
        Printer.info(`${chalk.cyan('banner renkler')} ile kullanılabilir renkleri görebilirsin.`);
        return;
    }

    if (bannerMgr.setColor(name, color)) {
        Printer.success(`"${chalk.white(name)}" banner rengi → ${chalk.cyan(color)}`);
    } else {
        Printer.error(`banner bulunamadı: ${chalk.white(name)}`);
    }
}

function _show(args, bannerMgr) {
    const name = args[0];
    if (!name) {
        // rastgele göster
        Printer.newline();
        console.log(bannerMgr.getRandomBanner());
        Printer.newline();
        return;
    }

    const banner = bannerMgr.getByName(name);
    if (!banner) {
        Printer.error(`banner bulunamadı: ${chalk.white(name)}`);
        return;
    }

    Printer.newline();
    console.log(bannerMgr._colorize(banner));
    Printer.newline();
}

function _showColors() {
    const colors = BannerManager.getAvailableColors();

    const solidColors = colors.filter(c => !c.startsWith('gradient:'));
    const gradientColors = colors.filter(c => c.startsWith('gradient:'));

    const colorMap = {
        'white': chalk.white.bold, 'red': chalk.red.bold, 'green': chalk.green.bold,
        'blue': chalk.blue.bold, 'yellow': chalk.yellow.bold, 'cyan': chalk.cyan.bold,
        'magenta': chalk.magenta.bold, 'gray': chalk.gray, 'grey': chalk.gray,
        'redBright': chalk.redBright.bold, 'greenBright': chalk.greenBright.bold,
        'blueBright': chalk.blueBright.bold, 'yellowBright': chalk.yellowBright.bold,
        'cyanBright': chalk.cyanBright.bold, 'magentaBright': chalk.magentaBright.bold,
    };

    Printer.newline();

    // solid renkler
    Printer.raw(`  ${chalk.white.bold('Düz Renkler:')}`);
    Printer.divider();
    solidColors.forEach(c => {
        const fn = colorMap[c] || chalk.white;
        console.log(`  ${fn('██')} ${c}`);
    });

    Printer.newline();

    // gradient renkler
    Printer.raw(`  ${chalk.white.bold('Gradient Renkler:')}`);
    Printer.divider();

    const gradientMap = {
        'gradient:fire': gradient(['#ff416c', '#ff4b2b']),
        'gradient:ocean': gradient(['#667eea', '#764ba2']),
        'gradient:lime': gradient(['#11998e', '#38ef7d']),
        'gradient:sunset': gradient(['#f7971e', '#ffd200']),
        'gradient:pink': gradient(['#ee9ca7', '#ffdde1']),
        'gradient:vice': gradient.vice,
        'gradient:rainbow': gradient.rainbow,
        'gradient:pastel': gradient.pastel,
        'gradient:cristal': gradient.cristal,
        'gradient:teen': gradient.teen,
        'gradient:mind': gradient.mind,
        'gradient:morning': gradient.morning,
        'gradient:retro': gradient.retro,
    };

    gradientColors.forEach(c => {
        const fn = gradientMap[c];
        const sample = fn ? fn('████████████████') : c;
        console.log(`  ${sample} ${c}`);
    });

    Printer.newline();
}
