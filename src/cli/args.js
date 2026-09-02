// Değer almayan bayraklar — "--dry-run al" gibi kullanımlarda
// sonraki kelimeyi yutmasınlar diye burada tanımlı.
const BOOLEAN_FLAGS = new Set([
    'help', 'version', 'json', 'quiet', 'yes', 'dry-run', 'headless', 'headful',
    'color', 'clock-sync', 'keep-open', 'interactive', 'save', 'now', 'verbose',
]);

const ALIASES = {
    h: 'help', V: 'version', q: 'quiet', y: 'yes', j: 'json',
    e: 'event', t: 'team', s: 'seats', c: 'config', n: 'dry-run', a: 'at',
};

/**
 * Basit ama öngörülebilir argüman ayrıştırıcı.
 *   --key value | --key=value | --no-key | -e 123 | pozisyonel
 */
function parse(argv) {
    const flags = {};
    const positionals = [];

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];

        if (arg === '--') {
            positionals.push(...argv.slice(i + 1));
            break;
        }

        if (arg.startsWith('--')) {
            let key = arg.slice(2);
            let value;

            const eq = key.indexOf('=');
            if (eq !== -1) {
                value = key.slice(eq + 1);
                key = key.slice(0, eq);
            }

            if (key.startsWith('no-') && value === undefined) {
                flags[key.slice(3)] = false;
                continue;
            }

            if (value !== undefined) { flags[key] = value; continue; }

            if (BOOLEAN_FLAGS.has(key)) { flags[key] = true; continue; }

            const next = argv[i + 1];
            if (next === undefined || next.startsWith('--')) { flags[key] = true; continue; }
            flags[key] = next;
            i++;
            continue;
        }

        if (arg.startsWith('-') && arg.length > 1 && !/^-\d/.test(arg)) {
            const short = arg.slice(1);
            const key = ALIASES[short] || short;

            if (BOOLEAN_FLAGS.has(key)) { flags[key] = true; continue; }

            const next = argv[i + 1];
            if (next === undefined || next.startsWith('-')) { flags[key] = true; continue; }
            flags[key] = next;
            i++;
            continue;
        }

        positionals.push(arg);
    }

    const command = positionals.shift() || null;
    return { command, positionals, flags };
}

module.exports = { parse, BOOLEAN_FLAGS, ALIASES };
