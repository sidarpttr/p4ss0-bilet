const fs = require('fs');
const path = require('path');
const chalk = require('chalk');

const BANNERS_DIR = path.join(__dirname, '../../data/banners');

// chalk renk haritası
const COLOR_MAP = {
    'white':      chalk.white.bold,
    'red':        chalk.red.bold,
    'green':      chalk.green.bold,
    'blue':       chalk.blue.bold,
    'yellow':     chalk.yellow.bold,
    'cyan':       chalk.cyan.bold,
    'magenta':    chalk.magenta.bold,
    'gray':       chalk.gray,
    'grey':       chalk.gray,
    'redBright':  chalk.redBright.bold,
    'greenBright': chalk.greenBright.bold,
    'blueBright': chalk.blueBright.bold,
    'yellowBright': chalk.yellowBright.bold,
    'cyanBright': chalk.cyanBright.bold,
    'magentaBright': chalk.magentaBright.bold,
};

/**
 * Banner dosya formatı (.txt):
 * 
 *   # color: red
 *   ASCII ART BURAYA
 *   ...
 * 
 * İlk satır "# color: <renk>" ise renk olarak okunur.
 * Yoksa default beyaz.
 * Geri kalan tüm satırlar ASCII art.
 * 
 * Yeni banner eklemek: data/banners/ klasörüne .txt dosyası at. bu kadar.
 */
class BannerManager {
    constructor() {
        this.banners = [];
        this._load();
    }

    _load() {
        try {
            if (!fs.existsSync(BANNERS_DIR)) {
                fs.mkdirSync(BANNERS_DIR, { recursive: true });
                return;
            }

            const files = fs.readdirSync(BANNERS_DIR).filter(f => f.endsWith('.txt'));
            
            for (const file of files) {
                try {
                    const raw = fs.readFileSync(path.join(BANNERS_DIR, file), 'utf-8');
                    const parsed = this._parseFile(raw, file);
                    this.banners.push(parsed);
                } catch(e) { /* dosya okunamazsa atla */ }
            }
        } catch (e) {
            this.banners = [];
        }
    }

    _parseFile(content, filename) {
        const lines = content.split('\n');
        let color = 'white';
        let artStartIdx = 0;

        // ilk satır color meta mı?
        if (lines[0] && lines[0].trim().startsWith('# color:')) {
            color = lines[0].trim().replace('# color:', '').trim().toLowerCase();
            artStartIdx = 1;
        }

        const art = lines.slice(artStartIdx).join('\n').replace(/\n+$/, '');
        const name = path.basename(filename, '.txt');

        return { name, color, art, filename };
    }

    /**
     * rastgele banner seç ve renklendir
     */
    getRandomBanner() {
        if (this.banners.length === 0) {
            return chalk.red.bold('   PASSO');
        }

        const banner = this.banners[Math.floor(Math.random() * this.banners.length)];
        return this._colorize(banner);
    }

    /**
     * isimle banner al
     */
    getByName(name) {
        return this.banners.find(b => b.name.toLowerCase() === name.toLowerCase());
    }

    /**
     * banner ekle — txt dosyası oluşturur
     */
    add(name, art, color = 'white') {
        if (!fs.existsSync(BANNERS_DIR)) {
            fs.mkdirSync(BANNERS_DIR, { recursive: true });
        }

        const filename = `${name}.txt`;
        const content = `# color: ${color}\n${art}\n`;
        fs.writeFileSync(path.join(BANNERS_DIR, filename), content, 'utf-8');

        // belleği güncelle
        const existing = this.banners.findIndex(b => b.name.toLowerCase() === name.toLowerCase());
        const entry = { name, color, art, filename };
        if (existing >= 0) {
            this.banners[existing] = entry;
        } else {
            this.banners.push(entry);
        }
    }

    /**
     * banner sil — txt dosyasını siler
     */
    remove(name) {
        const idx = this.banners.findIndex(b => b.name.toLowerCase() === name.toLowerCase());
        if (idx < 0) return false;

        const banner = this.banners[idx];
        const filePath = path.join(BANNERS_DIR, banner.filename);
        
        try {
            if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } catch(e) { /* ignore */ }

        this.banners.splice(idx, 1);
        return true;
    }

    /**
     * banner rengini değiştir — dosyayı yeniden yazar
     */
    setColor(name, color) {
        const banner = this.getByName(name);
        if (!banner) return false;
        
        banner.color = color;
        
        // dosyayı yeniden yaz
        const content = `# color: ${color}\n${banner.art}\n`;
        fs.writeFileSync(path.join(BANNERS_DIR, banner.filename), content, 'utf-8');
        return true;
    }

    /**
     * tüm banner listesi
     */
    list() {
        return this.banners.map(b => ({
            name: b.name,
            color: b.color || 'white',
            lines: (b.art || '').split('\n').length,
            file: b.filename,
        }));
    }

    /**
     * bannerları yeniden oku
     */
    reload() {
        this.banners = [];
        this._load();
    }

    static getAvailableColors() {
        return Object.keys(COLOR_MAP);
    }

    _colorize(banner) {
        const colorFn = COLOR_MAP[banner.color] || COLOR_MAP['white'];
        return colorFn(banner.art);
    }
}

module.exports = BannerManager;
