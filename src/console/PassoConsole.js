const readline = require('readline');
const chalk = require('chalk');
const Printer = require('./Printer');
const CommandRegistry = require('./CommandRegistry');
const SessionManager = require('./SessionManager');
const BannerManager = require('./BannerManager');

// commands
const HelpCommand = require('./commands/HelpCommand');
const SetCommand = require('./commands/SetCommand');
const ShowCommand = require('./commands/ShowCommand');
const ConnectCommand = require('./commands/ConnectCommand');
const RunCommand = require('./commands/RunCommand');
const StatusCommand = require('./commands/StatusCommand');
const ClearCommand = require('./commands/ClearCommand');
const ExitCommand = require('./commands/ExitCommand');
const BannerCommand = require('./commands/BannerCommand');
const ResetCommand = require('./commands/ResetCommand');
const BrowserCommand = require('./commands/BrowserCommand');
const RefreshCommand = require('./commands/RefreshCommand');
const UseCommand = require('./commands/UseCommand');
const LearnCommand = require('./commands/LearnCommand');
const DiagnoseCommand = require('./commands/DiagnoseCommand');
const SoakCommand = require('./commands/SoakCommand');
const RepairCommand = require('./commands/RepairCommand');
const ProbeCommand = require('./commands/ProbeCommand');

class PassoConsole {
    constructor() {
        this.registry = new CommandRegistry();
        this.session = new SessionManager();
        this.bannerManager = new BannerManager();
        this.rl = null;
        this._running = false;

        // komutları kaydet
        this.registry.register(HelpCommand);
        this.registry.register(SetCommand);
        this.registry.register(ShowCommand);
        this.registry.register(ConnectCommand);
        this.registry.register(RunCommand);
        this.registry.register(StatusCommand);
        this.registry.register(ClearCommand);
        this.registry.register(ExitCommand);
        this.registry.register(BannerCommand);
        this.registry.register(ResetCommand);
        this.registry.register(BrowserCommand);
        this.registry.register(RefreshCommand);
        this.registry.register(UseCommand);
        this.registry.register(LearnCommand);
        this.registry.register(DiagnoseCommand);
        this.registry.register(SoakCommand);
        this.registry.register(RepairCommand);
        this.registry.register(ProbeCommand);
    }

    start() {
        this._running = true;

        // banner
        Printer.banner(this.bannerManager);

        this._initReadline();
    }

    _initReadline() {
        if (this.rl) {
            try { this.rl.close(); } catch(e) {}
        }

        // readline setup
        this.rl = readline.createInterface({
            input: process.stdin,
            output: process.stdout,
            prompt: this._getPromptString(),
            completer: (line) => this._completer(line),
        });

        this.rl.prompt();

        this.rl.on('line', async (line) => {
            const trimmed = line.trim();
            if (!trimmed) {
                this.rl.prompt();
                return;
            }

            // Inquirer gibi interaktif prompterlarin stdout/stdin karismamasi icin:
            // Readline'i tamamen kapatiyoruz (suspend).
            this._isSuspended = true;
            this.rl.close();

            await this._dispatch(trimmed);

            if (this._running) {
                // Readline'i bastan baslatiyoruz (resume).
                this._isSuspended = false;
                this._initReadline();
            }
        });

        this.rl.on('close', () => {
            // Eger biz bilerek kapatmadiysak, programdan cikilmistir (Ctrl+C, vs.)
            if (!this._isSuspended && this._running) {
                this._running = false;
                Printer.newline();
                Printer.info(chalk.gray('ctrl+c — çıkış yapıldı.'));
                process.exit(0);
            }
        });
    }

    shutdown() {
        this._running = false;
        if (this.rl) {
            this.rl.close();
        }
    }

    async _dispatch(input) {
        const parts = input.split(/\s+/);
        const cmdName = parts[0];
        const args = parts.slice(1);

        // "show options" gibi iki kelimelik komutlar — ilk kelime komut, geri kalan args
        const cmd = this.registry.resolve(cmdName);

        if (!cmd) {
            Printer.error(`bilinmeyen komut: ${chalk.white(cmdName)}`);

            // benzer komut öner
            const suggestion = this._findSimilar(cmdName);
            if (suggestion) {
                Printer.info(`bunu mu demek istediniz: ${chalk.cyan(suggestion)}`);
            } else {
                Printer.info(`komut listesi için ${chalk.cyan('yardım')} yaz.`);
            }
            return;
        }

        const ctx = {
            session: this.session,
            registry: this.registry,
            console: this,
            bannerManager: this.bannerManager,
        };

        try {
            await cmd.execute(args, ctx);
        } catch (err) {
            Printer.error(`komut hatası: ${err.message}`);
        }
    }

    _findSimilar(input) {
        const all = this.registry.getCommandNames();
        const lower = input.toLowerCase();
        let best = null;
        let bestDist = Infinity;

        for (const name of all) {
            const d = _levenshtein(lower, name);
            if (d < bestDist && d <= 3) {
                bestDist = d;
                best = name;
            }
        }
        return best;
    }

    _completer(line) {
        const parts = line.split(/\s+/);
        
        if (parts.length <= 1) {
            // komut tamamlama
            const cmdNames = this.registry.getCommandNames();
            const hits = cmdNames.filter(c => c.startsWith(parts[0].toLowerCase()));
            return [hits.length ? hits : cmdNames, parts[0]];
        }

        const cmdName = parts[0].toLowerCase();
        
        // "ayarla" / "set" komutu — değişken isimleri tamamla
        if ((cmdName === 'ayarla' || cmdName === 'set') && parts.length === 2) {
            const optNames = this.session.getOptionNames();
            const hits = optNames.filter(o => o.startsWith(parts[1].toUpperCase()));
            return [hits.length ? hits : optNames, parts[1]];
        }

        // "göster" / "show" komutu — alt komutlar
        if ((cmdName === 'göster' || cmdName === 'goster' || cmdName === 'show') && parts.length === 2) {
            const subcommands = ['ayarlar', 'maçlar', 'kategoriler', 'options', 'events', 'categories'];
            const hits = subcommands.filter(s => s.startsWith(parts[1].toLowerCase()));
            return [hits.length ? hits : subcommands, parts[1]];
        }

        // "yardım" / "help" komutu — komut isimleri
        if ((cmdName === 'yardım' || cmdName === 'yardim' || cmdName === 'help' || cmdName === '?') && parts.length === 2) {
            const cmdNames = this.registry.getCommandNames();
            const hits = cmdNames.filter(c => c.startsWith(parts[1].toLowerCase()));
            return [hits.length ? hits : cmdNames, parts[1]];
        }

        return [[], line];
    }

    _getPromptString() {
        const s = this.session.session;
        const opts = this.session.options;
        
        // durum ikonu
        const connIcon = s.connected ? chalk.green('●') : chalk.red('○');
        
        // hedef
        let targetStr = '';
        if (opts.TEAM) targetStr = chalk.white(opts.TEAM);
        else if (opts.EVENT_ID) targetStr = chalk.white(`#${opts.EVENT_ID}`);
        
        // zaman
        let timeStr = '';
        if (opts.TARGET_TIME) {
            const parts = opts.TARGET_TIME.split(' ');
            timeStr = chalk.white(parts[1] || parts[0]);
        }

        // parçaları birleştir
        let statusParts = [connIcon];
        if (targetStr) statusParts.push(targetStr);
        if (timeStr) statusParts.push(timeStr);

        const status = statusParts.join(chalk.gray(' │ '));
        
        return `${chalk.red.bold('passo')} ${chalk.gray('(')}${status}${chalk.gray(')')} ${chalk.cyan('›')} `;
    }
}

// levenshtein distance — komut önerisi için
function _levenshtein(a, b) {
    const m = a.length, n = b.length;
    const dp = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
    for (let i = 0; i <= m; i++) dp[i][0] = i;
    for (let j = 0; j <= n; j++) dp[0][j] = j;
    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            dp[i][j] = a[i-1] === b[j-1]
                ? dp[i-1][j-1]
                : 1 + Math.min(dp[i-1][j], dp[i][j-1], dp[i-1][j-1]);
        }
    }
    return dp[m][n];
}

module.exports = PassoConsole;
