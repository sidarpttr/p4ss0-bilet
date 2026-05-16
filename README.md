## kurulum

Gereksinimler: Node.js (v18+) ve Chrome.

```bash
npm install
```

## baslatma

```bash
npm start
```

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
