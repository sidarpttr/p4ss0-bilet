# passo

Passo bilet istemcisi. İki arayüz, tek çekirdek:

- **CLI** — `passo al --event 11711234 --at "17.05.2026 12:00:00" --seats 2`
  Betiklenebilir, cron'a konur, çıkış kodu döner, `--json` ile makine okunur.
- **Etkileşimli konsol** — `passo` (argümansız). Sihirbazlı, eski akış.

## kurulum

Gereksinimler: Node.js 18+, sistemde kurulu **Google Chrome** (puppeteer'ın indirdiği
markasız Chromium'u Cloudflare ayırt ediyor; Chrome yoksa uyarı verilir ama denenir).

```bash
npm install
npm link          # istege bagli: "passo" komutu PATH'e girer
```

`npm link` yapmadıysan her yerde `node bin/passo.js` yaz.

## hızlı başlangıç

```bash
passo giriş                                   # bir kez: tarayıcı açılır, Passo'ya giriş yaparsın
passo maçlar --search trabzon                 # event id'yi bul
passo al --event 11711234 --at "17.05.2026 12:00:00" --seats 2
```

Oturum Chrome profilinde (`data/chrome_profile`) kalıcı. Bir kez giriş yaptıktan sonra
`al` komutu hiç pencere açmadan, arka planda çalışır.

## komutlar

| Komut | Ne yapar |
|---|---|
| `passo giriş` | Tarayıcıyı açar, giriş yapmanı bekler. Girişi **otomatik algılar** (ENTER'a basmana gerek yok). |
| `passo durum` | Bağlantı, user id, token ömrü, saat sapması. |
| `passo maçlar [--search <ad>] [--limit <n>]` | Etkinlikleri listeler (sayfalayarak, Türkçe karakter duyarsız arar). |
| `passo kategoriler --event <id>` | Kategori, fiyat, müsaitlik listesi. |
| `passo al ...` | Asıl komut: bekler, warm-up yapar, T-0'da bileti düşürür. |
| `passo tarayıcı` | Sepeti tamamlamak için tarayıcıyı ekrana getirir. |
| `passo ayar [anahtar] [değer]` | Kalıcı ayarları göster/değiştir. |
| `passo konsol` | Etkileşimli konsolu açar. |

Komutların İngilizce karşılıkları da çalışır: `login`, `status`, `events`,
`categories`, `run`, `browser`, `config`, `console`.

### `al` seçenekleri

| Seçenek | Açıklama |
|---|---|
| `-e, --event <id>` | Hedef etkinlik id — **en hızlısı**, T-0'da arama yapmaz. |
| `-t, --team <ad>` | İsimle arama (`besiktas` ≡ `Beşiktaş`). |
| `-a, --at <zaman>` | `"17.05.2026 12:00:00"`, `"17.05.2026 12:00"`, `"2026-05-17 12:00"` veya `"12:00"`. Sadece saat verirsen bugüne uygulanır; saat geçmişse yarına kayar. |
| `--in <süre>` | Şu andan itibaren: `90s`, `5m`, `2h`. |
| `--now` | Beklemeden hemen dener. |
| `-s, --seats <n>` | Bilet adedi. Gerçekten API gövdesine gider. |
| `--deadline <süre>` | T-0 sonrası ne kadar süre denensin (vars. `120s`). Stok akışını yakalamak için blok taramasını baştan tekrarlar. |
| `--warmup <süre>` | Warm-up penceresi (vars. `60s`). |
| `--heartbeat <süre>` | Beklerken token tazeleme aralığı (vars. `120s`). |
| `-n, --dry-run` | Prova: blok bulmaya kadar gider, **sepete eklemez**. Kurulumu satıştan önce test etmek için. |
| `--keep-open` | Başarıdan sonra tarayıcıyı ekranda tutar (TTY'de varsayılan). |
| `--save` | Verilen hedef/zaman/adedi ayar dosyasına yazar. |

Genel: `-c/--config <yol>`, `--profile <yol>`, `--chrome <yol>`, `--genre <id>`,
`--headless`, `--no-clock-sync`, `-j/--json`, `-q/--quiet`, `--no-color`, `-h/--help`, `-V/--version`.

## ayarlar

Öncelik: **CLI bayrağı > ortam değişkeni > ayar dosyası > varsayılan**.

```bash
passo ayar                    # etkin tüm değerler + dosya yolu
passo ayar seats 2            # kalıcı yaz
passo ayar deadlineSec 180
```

Dosya: `data/settings.json` (`PASSO_CONFIG` veya `--config` ile değişir).
Sadece varsayılandan sapan alanlar yazılır.

Anahtarlar: `baseUrl`, `siteUrl`, `genreId`, `eventId`, `team`, `targetTime`, `seats`,
`chromePath`, `profileDir`, `headless`, `warmupSec`, `heartbeatSec`, `deadlineSec`,
`loginTimeoutSec`, `clockSync`, `clockSyncMinMs`.

Ortam değişkenleri: `PASSO_CONFIG`, `PASSO_CHROME`, `PASSO_PROFILE`, `PASSO_HEADLESS`,
`PASSO_GENRE_ID`, `PASSO_EVENT_ID`, `PASSO_TEAM`, `PASSO_SEATS`, `PASSO_WARMUP`,
`PASSO_HEARTBEAT`, `PASSO_DEADLINE`, `PASSO_BASE_URL`, `PASSO_SITE_URL`.

## otomasyon

Çıkış kodları:

| Kod | Anlam |
|---|---|
| 0 | başarılı |
| 2 | kullanım hatası |
| 3 | giriş gerekli (`passo giriş`) |
| 4 | hedef bulunamadı |
| 5 | stok yok / sepete eklenemedi |
| 6 | iptal (Ctrl+C) |
| 7 | zaman aşımı |
| 8 | tarayıcı hatası |
| 9 | api hatası |

`--json` modunda: günlükler **stderr**'e JSONL, nihai sonuç **stdout**'a tek JSON satırı.

```bash
passo al --event 11711234 --at "17.05.2026 12:00:00" --json --quiet \
  | jq -r 'if .ok then "sepette: \(.blockId)" else "hata: \(.error)" end'
```

cron ile (satıştan 10 dk önce başlat, kendisi T-0'a kadar bekler):

```cron
50 11 17 5 *  cd /opt/passo && /usr/bin/node bin/passo.js al \
  --event 11711234 --at "17.05.2026 12:00:00" --seats 2 --json --quiet \
  >> /var/log/passo.log 2>&1
```

Not: cron altında ekran (DISPLAY) gerekir — Chrome headful çalışır, pencere ekran dışına
konumlanır. Gerçekten başsız sunucuda `xvfb-run` kullan; `--headless` Cloudflare riskini
ciddi artırır.

## programatik kullanım

```js
const PassoClient = require('./src/core/PassoClient');

const client = new PassoClient({ seats: 2, deadlineSec: 180 });
client.on('log',   e => console.log(e.level, e.message));
client.on('phase', e => console.log('faz:', e.phase));
client.on('tick',  e => process.stdout.write(`\r${e.remainingMs}ms`));

await client.connect();                       // profildeki oturumu kullanır
const res = await client.run({
    eventId: '11711234',
    at: moment('17.05.2026 12:00:00', 'DD.MM.YYYY HH:mm:ss'),
    seats: 2,
    signal: abortController.signal,           // iptal edilebilir
});
console.log(res.ok, res.blockId, res.elapsedMs);
await client.close();
```

`PassoClient` hiçbir şey yazdırmaz; tüm ilerleme `log` / `phase` / `tick` /
`login-required` / `session-lost` olaylarıyla dışarı verilir. Hatalar `PassoError`
(`code`, `exitCode`) tipindedir.

## nasıl çalışıyor

1. **Oturum** — Chrome, kalıcı bir profille açılır; istekler sayfa bağlamından (`fetch`)
   gider, böylece Cloudflare clearance çerezi ve TLS parmak izi gerçek tarayıcınınkiyle aynıdır.
2. **Token** — `localStorage.storage_token`. `TokenGuard` bunu bekleme boyunca canlı tutar:
   `hotSwap` (~10ms, 401 anında bile), `beat` (~100ms, nabız), `hardRefresh` (~3-10s, sadece warm-up öncesi).
3. **Saat** — T-0 tamamen yerel saate dayanır. İstemci sunucunun `Date` başlığıyla sapmayı
   ölçer ve 1.2 saniyeden büyük sapmayı düzeltir (`--no-clock-sync` ile kapatılır).
4. **Satın alma** — kategoriler ucuzdan pahalıya taranır, ilk müsait blok sepete eklenir.
   `--deadline` bitene kadar bırakmaz; stok açıldıkça tarama tekrarlanır.

## sorun giderme

| Belirti | Çözüm |
|---|---|
| `giriş gerekli` (çıkış 3) | `passo giriş`. Oturum profilde tutulur, token'ın ömrü dolmuş olabilir. |
| `tarayıcı açılamadı` (çıkış 8) | Başka bir `passo` süreci aynı profili kilitliyor olabilir; kapat ya da `--profile` ile ayrı profil ver. |
| Cloudflare doğrulaması takılıyor | Sistem Chrome'u kurulu mu? `passo durum` uyarı veriyorsa `--chrome /yol/chrome` ver. `--headless` kullanma. |
| Pencere ekranda görünüyor | Pencere yöneticisi ekran dışı konumu kabul etmiyor; `passo ayar headless true` (Cloudflare riski artar). |
| Saat sapması uyarısı | Makinenin NTP'si bozuk; düzelt. İstemci yine de düzeltme uygular. |

## testler

```bash
npm test        # ağ/tarayıcı gerektirmeyen duman testleri
```

---

# etkileşimli konsol

Argümansız `passo` (veya `passo konsol`) eski sihirbazlı akışı açar:
`bağlan` → `ayarla` → `başlat`. Diğer komutlar: `göster`, `seç`, `durum`, `yenile`,
`tarayıcı`, `sıfırla`, `banner`, `temizle`, `çıkış`.

## operasyon kayitlari

### 1: baglanti

```bash
   ██████╗  █████╗ ███████╗███████╗ ██████╗ 
   ██╔══██╗██╔══██╗██╔════╝██╔════╝██╔═══██╗
   ██████╔╝███████║███████╗███████╗██║   ██║
   ██╔═══╝ ██╔══██║╚════██║╚════██║██║   ██║
   ██║     ██║  ██║███████║███████║╚██████╔╝
   ╚═╝     ╚═╝  ╚═╝╚══════╝╚══════╝ ╚═════╝
   
╭  hızlı başlangıç  ─────────────────────────────╮
│ 1. bağlan    → passo hesabına giriş yap        │
│ 2. ayarla    → hedef takım/maç ve saat belirle │
│ 3. başlat    → atış sistemini devreye sok      │
╰────────────────────────────────────────────────╯
 yardım yazarak listeleyin

passo (○) › bağlan

  [1/4] tarayıcı açılıyor...
  [+] tarayıcı hazır.

╭  GIRIS GEREKLI  ───────────────────╮
│   Passo hesabına giriş yap.        │
│   Bitince buraya dön ve ENTER bas. │
╰────────────────────────────────────╯

? Giriş yaptım → 
  [2/4] token alınıyor...
  [+] token alındı: DHZHUMUdA8HUDTlgRWfY+jQbYbdvt1...
  [3/4] CORS bypass için tarayıcı yeniden başlatılıyor...
  [+] CORS bypass aktif.
  [4/4] kullanıcı bilgileri doğrulanıyor...
  [+] doğrulandı.

╭  BAGLANDI  ─────────────────────╮
│   Bağlantı:   başarılı          │
│   User ID:    5*******          │
│   Tarayıcı:   CORS bypass aktif │
╰─────────────────────────────────╯

passo (●) › 
```

### faz 2: hedefleme

```bash
passo (●) › ayarla

  ──────────────────────────────────────────────────
  HEDEF VE ZAMAN SIHIRBAZI
  ──────────────────────────────────────────────────

? Hedef belirleme yöntemi: 2) Listeden Maç Seç
  [+] 9 maç çekildi.

  Aktif Maçlar
  ╭───┬──────────┬───────────────────┬──────────╮
  │ # │ Event ID │ Maç               │ Tarih    │
  ├───┼──────────┼───────────────────┼──────────┤
  │ 1 │ 11711*** │ Ayvalıkgücü B..   │ 2026-0.. │
  │ 2 │ 11719*** │ Zecorner Kays..   │ 2026-0.. │
  │ 3 │ 11712*** │ Fenerbahçe A...   │ 2026-0.. │
  │ 4 │ 11712*** │ Hesap.Com Ant..   │ 2026-0.. │
  │ 5 │ 11711*** │ Trabzonspor A..   │ 2026-0.. │
  │ 6 │ 11756*** │ Fenerbahçe ar..   │ 2026-0.. │
  │ 7 │ 641***   │ Kocaelispor 2..   │ 2027-0.. │
  │ 8 │ 634***   │ Galatasaray A..   │ 2027-0.. │
  │ 9 │ 642***   │ Trabzonspor  ..   │ 2027-0.. │
  ╰───┴──────────┴───────────────────┴──────────╯

? Hangi maçı istiyorsunuz? (İptal için 0 girin): 5
? Biletler hangi gün satışa çıkıyor? Bugün
? Saat kaçta? (HH:mm): 12:00
? Kaç bilet alınacak? 1

╭  AYARLAR KAYDEDILDI  ────────────────────────────────────╮
│   Takım: Trabzonspor A.Ş.- Natura Dünyası Gençlerbirliği │
│   Zaman:    17.05.2026 12:00:00                          │
│   Bilet:    1 adet                                       │
╰──────────────────────────────────────────────────────────╯

passo (● │ Trabzonspor A.Ş.- Natura Dünyası Gençlerbirliği │ 12:00:00) › 
```

### faz 3: tetik

```bash
passo (● │ Trabzonspor A.Ş.- Natura Dünyası Gençlerbirliği │ 12:00:00) › başlat

  ──────────────────────────────────────────────────
  MISYON BASLATILIYOR
  ──────────────────────────────────────────────────

  Hedef            Event
  Zaman            17.05.2026 12:00:00
  Bilet            1 adet

  ──────────────────────────────────────────────────

╭  WARM-UP  ───────────────────────╮
│   WARM-UP FAZI! 60 saniye kaldı. │
╰──────────────────────────────────╯

[!] 5 SANIYE KALDI! tetik hazir...

╔════════════════════════════════════╗
║    SATIS BASLADI! [02:47:00.004]   ║
╚════════════════════════════════════╝

  [1/5] doğrudan Event ID 11711*** kullanılıyor...
  [2/5] kategoriler çekiliyor...
  [+] 9 kategori çekildi.
  [3/5] uygun blok aranıyor...
  [+] blok bulundu: 40*** (kategori: 13233***)
  [4/5] sepete ekleniyor...
  [+] sepete eklendi!

  [5/5] tamamlandı!

╔═══════════════════════════════════════════════════════════════════╗
║                                                                   ║
║    ██████╗ ██╗██╗     ███████╗████████╗                           ║
║    ██╔══██╗██║██║     ██╔════╝╚══██╔══╝                           ║
║    ██████╔╝██║██║     █████╗     ██║                              ║
║    ██╔══██╗██║██║     ██╔══╝     ██║                              ║
║    ██████╔╝██║███████╗███████╗   ██║                              ║
║    ╚═════╝ ╚═╝╚══════╝╚══════╝   ╚═╝                              ║
║                                                                   ║
║    SEPETE EKLENDİ! TARAYICIYI YENİLEYİN. 10 DAKİKA SÜRENİZ VAR!!! ║
║                                                                   ║
╚═══════════════════════════════════════════════════════════════════╝


  [+] tarayıcı açıldı. lütfen işlemi tarayıcıdan tamamlayın.
```
