/**
 * ═══════════════════════════════════════════════════════════════════════════
 * DÜZEN DEFTERİ (THE ARRAY) NÖBETİ — on yasa (2026-09-11)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Bu nöbet `src/content/duzen-defteri/duzen-defteri.icerik.ts` bildirimini
 * çivileler. İçerik 2026-09-10'da indi (48b44e5), nöbeti inmedi — üretim
 * ajanı bütçede düştü (`selam-vast-kay.md` "ÜRETİLEMEDİ — 10 kalem"). Bu
 * dosya o boşluğu kapatır. Yasalar ADLIDIR; her biri kendi mutasyonuyla
 * kırılır (`tools/nobet/duzen-defteri-mutasyon.sh`).
 *
 *  YASA-1  KANALSIZ İÇERİK YOK      her parça ve her sıra kapısı KAPALI
 *                                   sözlükten bir kanal taşır; kanal ACIK ve
 *                                   BAYRAKSIZ; substrat halkaları repoda
 *                                   CANLI (yorumlar ayıklanarak ölçülür);
 *                                   zincir yolu bayraksız; sıralama kanalı
 *                                   GERÇEKTEN iz yazıyor
 *  YASA-2  KAZANILAN ≠ SATIN ALINAN token TÜRETİLİR (elle yazılmaz);
 *                                   brandGold YALNIZ kanıt satırında; hiçbir
 *                                   şey satılmaz (`fiyat: null`); boş yuva
 *                                   MAĞAZAYA ÇIKMAZ
 *  YASA-3  HATIRLAR, SEÇMEZ         beş etki alanı SIFIR; çözücü en yakın
 *                                   parçayı KOYMAZ; kısmi kurulum SÖYLENİR;
 *                                   açık sıra sayısı paradan bağımsız
 *  YASA-4  EŞİK REPODAN OKUNUR      25 = `GILD_THRESHOLD` · 100 = REWARD_TABLE
 *                                   en geniş bandı · yuva 1..3 = equip kapısı ·
 *                                   iki tahta = iOS'un kuşandığı iki gameSlug ·
 *                                   süre dayanağı bayatlamaz
 *  YASA-5  SAYAÇ MÜHRÜ DELMEZ       sayaç KENDİ satırında; peakCombo/bestScore
 *                                   (20.46 mührü) ve gildedAt/masteryCount
 *                                   (satılabilir kostüm komşusu) OKUNMAZ;
 *                                   modül SAF (prisma/redis yok)
 *  YASA-6  YASAK DİL                aciliyet · sakinleştirme · çarpan · mağaza ·
 *                                   otomatik · referans IP · tutulmuş ad —
 *                                   sözlükler BOŞALTILARAK yeşil kalınamaz
 *  YASA-7  AD TEK                   "THE ARRAY" iki depoda da başka hiçbir
 *                                   şeyin adı değil; "THE STANDING" tutulmuş
 *                                   (`TmeStandAttempt` şemada) ve yasak
 *  YASA-8  HAREKET DÜRÜST           her kalem RDLMotion sözlüğünden; bütçe
 *                                   token süresinden TÜRETİLİR; Reduce Motion
 *                                   hâli dürüst; sürekli çizim YOK; ölçülmemiş
 *                                   parlama PARK'ta ve 8.33 ms tabanı adlı
 *  YASA-9  UX ERİŞİLEBİLİR          ≥44pt · VoiceOver DÜĞME/METİN · ≤2 dokunuş ·
 *                                   boş durum iki dilli · örnek ad DÜZEN DEĞİL
 *  YASA-10 RED/PARK SEBEPSİZ OLMAZ  park edilen sıra bayrak ARKASINDA ölçülmüş;
 *                                   kopyalanmayan her kalem NİYE taşır
 *
 * ⚠ VARLIK SORGUSU KÖRDÜR: halka testleri "sembol dosyada geçiyor mu" DEMEZ —
 *   yorumları AYIKLAR (yorum kodu taklit eder). Yalnız MÜHRÜN kendisi ve süre
 *   dayanağı YORUMDA yaşar; onlar bilerek ham okunur ve öyle söylenir.
 * ⚠ Bu nöbet SAFTIR: DB yok, Redis yok, ağ yok. Paylaşımlı test DB'sindeki
 *   çok-ajanlı kararsızlık bu dosyayı ETKİLEMEZ.
 */

import * as fs from 'fs';
import * as path from 'path';

import {
  AD_EN,
  AD_TR,
  KULLANILAN_KANALLAR,
  SUBSTRAT_KANITI,
  TAHTALAR,
  YUVA_NOLARI,
  YUVA_TAVANI,
  ZINCIR_ESIGI,
  SIRA_ESIGI,
  SIRA_KAPILARI,
  ACIK_SIRA_SAYISI,
  SAYAC_ANAHTARI,
  YASAK_SAYAC_KAYNAKLARI,
  ETKI_ALANLARI,
  EKONOMIK_ETKI,
  SATILABILIR,
  OTOMATIK_KURULUM,
  bosYuvaYolu,
  duzenCoz,
  kurulumKarnesi,
  acikSiraSayisi,
  AD_TAVANI,
  duzenAdiGecerliMi,
  METINLER,
  BOSLUK_METNI,
  KURULUM_METNI,
  ORNEK_ADLAR,
  YASAK_ACILIYET,
  YASAK_SAKINLESTIRME,
  YASAK_CARPAN,
  YASAK_MAGAZA,
  YASAK_OTOMATIK,
  YASAK_REFERANS_IP,
  YASAK_TUTULMUS_AD,
  YASAK_SOZLUKLER,
  tumOyuncuMetinleri,
  HAREKET,
  UX,
  BOS_YUVA_SATIR_KAYNAGI,
  PARK,
  KOPYALANMAYACAKLAR,
  KANAL_DEFTERI,
  renkRolu,
  type Duzen,
  type SahipOlunan,
} from '../../src/content/duzen-defteri/duzen-defteri.icerik';
import { izTutarliMi } from '../../src/features/user/item/kanal-haritasi';

const KOK = path.resolve(__dirname, '../..');
/** iOS deposu — kardeş nöbetlerle aynı çözüm (agirlik-kapisi · kavsak-esik). */
const IOS_KOK = process.env.CHW_IOS_KOK ?? '/Users/ustareader/Documents/CryptoHighwayIOS';

const ICERIK_DOSYASI = 'src/content/duzen-defteri/duzen-defteri.icerik.ts';

const oku = (goreli: string): string => fs.readFileSync(path.join(KOK, goreli), 'utf8');
const okuIos = (goreli: string): string => fs.readFileSync(path.join(IOS_KOK, goreli), 'utf8');

/** `ios:` önekli halka iOS deposundan, geri kalanı sunucudan okunur. */
function halkaOku(dosya: string): string {
  return dosya.startsWith('ios:') ? okuIos(dosya.slice('ios:'.length)) : oku(dosya);
}

/**
 * Yorumları söker. Kusuru ANLATAN yorum kusurun metnini ALINTILAR; metin
 * nöbetleri önce yorumu ayıklamazsa kendi belgelerini kanıt sanar.
 */
function yorumsuz(kaynak: string): string {
  return kaynak
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .split('\n')
    .map((s) => s.replace(/(^|[^:])\/\/.*$/, '$1'))
    .join('\n');
}

/** Oyuncunun GÖRDÜĞÜ + DUYDUĞU her metin: içeriğin toplayıcısı + VoiceOver. */
function oyuncuMetinleri(): string[] {
  return [...tumOyuncuMetinleri(), ...UX.map((u) => u.voiceOver)];
}

/** `src` altındaki .ts dosyalarını yürür (node_modules src altında değil). */
function tsDosyalari(dizin: string, topla: string[] = []): string[] {
  for (const ad of fs.readdirSync(dizin)) {
    const tam = path.join(dizin, ad);
    if (fs.statSync(tam).isDirectory()) tsDosyalari(tam, topla);
    else if (tam.endsWith('.ts')) topla.push(tam);
  }
  return topla;
}

const sayi = (kaynak: string, desen: RegExp): number => {
  const m = kaynak.match(desen);
  if (!m) throw new Error(`desen bulunamadı: ${desen}`);
  return Number(m[1]);
};

// ═══════════════════════════════════════════════════════════════════════════
describe('YASA-1 · KANALSIZ İÇERİK YOK', () => {
  const kullanilan = new Set<string>([
    ...KULLANILAN_KANALLAR,
    ...SIRA_KAPILARI.map((k) => k.kanal),
  ]);

  it('her içerik parçası ve her sıra kapısı KAPALI sözlükten bir kanal taşır', () => {
    expect(METINLER.length).toBeGreaterThan(0);
    for (const m of METINLER) expect(KULLANILAN_KANALLAR).toContain(m.kanal);
    for (const k of SIRA_KAPILARI) expect(KULLANILAN_KANALLAR).toContain(k.kanal);
    for (const id of kullanilan) expect(KANAL_DEFTERI).toHaveProperty(id);
  });

  it('kullanılan her kanal bugün ACIK, bayraksız, kazanım yolu ve izi tutarlı', () => {
    expect(kullanilan.size).toBeGreaterThanOrEqual(2);
    for (const id of kullanilan) {
      const kanal = KANAL_DEFTERI[id as keyof typeof KANAL_DEFTERI];
      expect(kanal.talep).toBe('ACIK');
      expect(kanal.bayrak).toBeNull();
      expect(kanal.kazanimYolu).toBe(true);
      expect(izTutarliMi(kanal)).toBe(true);
    }
  });

  it('substratın her halkası repoda CANLI (yorumlar ayıklanmış) ve bayraksız', () => {
    expect(SUBSTRAT_KANITI.length).toBeGreaterThanOrEqual(7);
    expect(SUBSTRAT_KANITI.some((h) => h.dosya.startsWith('ios:'))).toBe(true);
    for (const halka of SUBSTRAT_KANITI) {
      const govde = yorumsuz(halkaOku(halka.dosya));
      expect(govde.includes(halka.sembol)).toBe(true);
      expect(halka.bayrak).toBeNull();
    }
  });

  it('zincir tamamlanma yolu BAYRAKSIZ: soket dosyasında hiçbir bayrak kapısı yok', () => {
    const soket = yorumsuz(oku('src/features/lfa/lfa.socket.ts'));
    expect(soket).toContain('void registerIdentityMasteryTick(userId)');
    expect(soket).not.toMatch(/isFeatureEnabled|FeatureFlag|flags\./);
  });

  it('sıralama kanalı GERÇEKTEN iz yazıyor ve haftalık kapanış cron ile kurulu', () => {
    const worker = yorumsuz(oku('src/workers/lfa-leaderboard-reward.worker.ts'));
    expect(worker).toContain('async function grantRewardItem');
    expect(worker).toContain("acquisition: 'EARNED_RANK'");
    expect(worker).toContain("'0 0 * * 1'");
    expect(worker).toContain("'lfa:leaderboard:weekly'");
    const kayit = yorumsuz(oku('src/workers/run-worker.ts'));
    expect(kayit).toContain('startLFALeaderboardRewardWorker()');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('YASA-2 · KAZANILAN ≠ SATIN ALINAN', () => {
  it('her metnin token\'ı kanalından TÜRETİLMİŞ — elle yazılmış ikinci renk yok', () => {
    for (const m of METINLER) {
      expect(m.token).toBe(renkRolu(KANAL_DEFTERI[m.kanal]));
    }
  });

  it('kullanılan kanallar arasında ÖDEME kanalı yok (hepsi altın cinsinden)', () => {
    for (const id of KULLANILAN_KANALLAR) {
      expect(renkRolu(KANAL_DEFTERI[id])).toBe('brandGold');
    }
  });

  it('yüzeyde brandGold YALNIZ kanıt satırında; krom nötr', () => {
    const altinlar = UX.filter((u) => u.token === 'brandGold').map((u) => u.kimlik);
    expect(altinlar).toEqual(['kanit']);
    for (const u of UX) {
      if (u.kimlik !== 'kanit') expect(u.token).toBe('notr');
    }
  });

  it('hiçbir şey satılmaz: parça · sıra · slot sayısı — hiçbir para biriminde', () => {
    expect(SATILABILIR).toBe(false);
    for (const m of METINLER) expect(m.satilir).toBe(false);
    for (const k of SIRA_KAPILARI) {
      expect(k.fiyat).toBeNull();
      expect(['ZINCIR', 'SIRALAMA']).toContain(k.kanit);
    }
  });

  it('boş yuva MAĞAZAYA değil kazanım yoluna çıkar (tek kaynak KANAL_DEFTERI)', () => {
    const yol = bosYuvaYolu();
    expect(BOS_YUVA_SATIR_KAYNAGI).toBe('KANAL_DEFTERI');
    expect(['STORE', 'SUBSCRIPTION', 'TERMINAL', 'YOK']).not.toContain(yol.yuzey);
    expect(KANAL_DEFTERI[yol.kanal].kazanimYolu).toBe(true);
    expect(yol.yuzey).toBe(KANAL_DEFTERI[yol.kanal].yuzey);
    // Çözücünün ürettiği her boş yuva da aynı yola çıkar.
    const durumlar = duzenCoz(
      { ad: 'x', yuvalar: [{ tahta: 'lfa', yuva: 1, itemCode: 'YOK_BOYLE', seviye: 0 }] },
      [],
    );
    expect(durumlar[0].hal).toBe('BOS');
    if (durumlar[0].hal === 'BOS') {
      expect(durumlar[0].yuzey).toBe(yol.yuzey);
      expect(durumlar[0].kanal).toBe(yol.kanal);
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('YASA-3 · HATIRLAR, SEÇMEZ', () => {
  const envanter: SahipOlunan[] = [
    { itemCode: 'FIRE_STONE', seviye: 1, userItemId: 'u-fire-1' },
    { itemCode: 'FIRE_STONE', seviye: 2, userItemId: 'u-fire-2' },
    { itemCode: 'KEYBOARD', seviye: 0, userItemId: 'u-kb-0' },
  ];

  it('beş etki alanı da SIFIR — düzen hiçbir birim üretmez', () => {
    expect(ETKI_ALANLARI.length).toBe(5);
    for (const alan of ETKI_ALANLARI) expect(EKONOMIK_ETKI[alan]).toBe(0);
  });

  it('oyun senin yerine kurmaz: çözücü EN YAKIN parçayı koymaz', () => {
    expect(OTOMATIK_KURULUM).toBe(false);
    const duzen: Duzen = {
      ad: 'Sabah düzeni',
      yuvalar: [
        { tahta: 'lfa', yuva: 1, itemCode: 'FIRE_STONE', seviye: 2 },
        { tahta: 'lfa', yuva: 2, itemCode: 'FIRE_STONE', seviye: 3 },
        { tahta: 'crypto', yuva: 1, itemCode: 'KEYBOARD', seviye: 0 },
        { tahta: 'crypto', yuva: 2, itemCode: 'ICE_STONE', seviye: 0 },
      ],
    };
    const d = duzenCoz(duzen, envanter);
    expect(d[0]).toMatchObject({ hal: 'DOLU', userItemId: 'u-fire-2' });
    // Seviye 3 yok; seviye 1 ve 2 VAR ama KONULMAZ — yuva boş, sebebi adlı.
    expect(d[1]).toMatchObject({ hal: 'BOS', sebep: 'SEVIYE_KAYDI' });
    expect(d[2]).toMatchObject({ hal: 'DOLU', userItemId: 'u-kb-0' });
    expect(d[3]).toMatchObject({ hal: 'BOS', sebep: 'PARCA_YOK' });
  });

  it('kısmi kurulum SÖYLENİR: sayı yuvarlanmaz, boş yuva adlı sebep taşır', () => {
    const d = duzenCoz(
      {
        ad: 'x',
        yuvalar: [
          { tahta: 'lfa', yuva: 1, itemCode: 'FIRE_STONE', seviye: 1 },
          { tahta: 'lfa', yuva: 2, itemCode: 'ICE_STONE', seviye: 0 },
        ],
      },
      envanter,
    );
    const karne = kurulumKarnesi(d);
    expect(karne).toMatchObject({ kurulan: 1, bosKalan: 1, toplam: 2 });
    expect(karne.kurulan + karne.bosKalan).toBe(karne.toplam);
    expect(karne.bosluklar[0].sebep).toBe('PARCA_YOK');
    expect(karne.bosluklar[0].kayit.itemCode).toBe('ICE_STONE');
  });

  it('açık sıra sayısı YALNIZ iki kanıttan okunur; imzada para yok', () => {
    expect(acikSiraSayisi.length).toBe(1);
    expect(acikSiraSayisi({ zincirSayisi: 0, haftalikSira: null })).toBe(0);
    expect(acikSiraSayisi({ zincirSayisi: ZINCIR_ESIGI - 1, haftalikSira: null })).toBe(0);
    expect(acikSiraSayisi({ zincirSayisi: ZINCIR_ESIGI, haftalikSira: null })).toBe(1);
    expect(acikSiraSayisi({ zincirSayisi: 0, haftalikSira: SIRA_ESIGI })).toBe(1);
    expect(acikSiraSayisi({ zincirSayisi: 0, haftalikSira: SIRA_ESIGI + 1 })).toBe(0);
    expect(acikSiraSayisi({ zincirSayisi: 10_000, haftalikSira: 1 })).toBe(ACIK_SIRA_SAYISI);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('YASA-4 · EŞİK REPODAN OKUNUR (uydurulmaz)', () => {
  it('birinci sıra eşiği = deponun kendi veteran eşiği GILD_THRESHOLD', () => {
    const mastery = yorumsuz(oku('src/features/user/item/identity-mastery.service.ts'));
    const gild = sayi(mastery, /GILD_THRESHOLD\s*=\s*(\d+)/);
    expect(ZINCIR_ESIGI).toBe(gild);
    expect(SIRA_KAPILARI[0]).toMatchObject({ sira: 1, kanit: 'ZINCIR', esik: ZINCIR_ESIGI });
  });

  it('ikinci sıra eşiği = REWARD_TABLE\'ın en geniş bandının ucu ve ödül döngüsünün tavanı', () => {
    const worker = yorumsuz(oku('src/workers/lfa-leaderboard-reward.worker.ts'));
    const bantlar = [...worker.matchAll(/rankStart:\s*(\d+),\s*rankEnd:\s*(\d+)/g)].map((m) => ({
      bas: Number(m[1]),
      son: Number(m[2]),
    }));
    expect(bantlar.length).toBeGreaterThanOrEqual(5);
    const enGenis = bantlar.reduce((a, b) => (b.son - b.bas > a.son - a.bas ? b : a));
    expect(SIRA_ESIGI).toBe(enGenis.son);
    expect(SIRA_ESIGI).toBe(Math.max(...bantlar.map((b) => b.son)));
    expect(worker).toContain(`Math.min(rankedUserIds.length, ${SIRA_ESIGI})`);
    expect(SIRA_KAPILARI[1]).toMatchObject({ sira: 2, kanit: 'SIRALAMA', esik: SIRA_ESIGI });
  });

  it('açık sıra sayısı kapılardan TÜRER; park edilen üçüncü sıra aynı anda açık olamaz', () => {
    expect(ACIK_SIRA_SAYISI).toBe(SIRA_KAPILARI.length);
    const parkli = PARK.some((p) => p.kimlik === 'ucuncuSira');
    expect(parkli).toBe(true);
    expect(SIRA_KAPILARI.length).toBe(2);
    expect(new Set(SIRA_KAPILARI.map((k) => k.sira)).size).toBe(SIRA_KAPILARI.length);
  });

  it('yuvalar equip kapısının birebir aynası (slot < 1 || slot > 3)', () => {
    const servis = yorumsuz(oku('src/features/user/item/user.item.service.ts'));
    const m = servis.match(/slot\s*<\s*(\d+)\s*\|\|\s*slot\s*>\s*(\d+)/);
    expect(m).not.toBeNull();
    const [alt, ust] = [Number(m![1]), Number(m![2])];
    const beklenen = Array.from({ length: ust - alt + 1 }, (_, i) => alt + i);
    expect([...YUVA_NOLARI]).toEqual(beklenen);
    expect(YUVA_TAVANI).toBe(TAHTALAR.length * YUVA_NOLARI.length);
  });

  it('iki tahta gerçek: iOS ikisini de aynı API ile kuşanıyor; klavye crypto yuva 1\'de', () => {
    expect([...TAHTALAR]).toEqual(['lfa', 'crypto']);
    const ios = yorumsuz(okuIos('CryptoHighway/Service/BackendService/LFAService.swift'));
    for (const tahta of TAHTALAR) expect(ios).toContain(`gameSlug: "${tahta}"`);
    const kaldirac = yorumsuz(oku('src/features/leverage/deployment/deployment.service.ts'));
    expect(kaldirac).toContain("CRYPTO_GAME_SLUG = 'crypto'");
    expect(kaldirac).toContain("KEYBOARD_ITEM_CODE = 'KEYBOARD'");
    const ilkOdul = yorumsuz(oku('src/features/reward/early-user-reward.service.ts'));
    expect(ilkOdul).toMatch(/gameSlug:\s*'crypto',\s*slot:\s*1,/);
    const sema = yorumsuz(oku('prisma/schema.prisma'));
    expect(sema).toContain('@@unique([userId, gameSlug, slot])');
    expect(sema).toContain('@@unique([userId, itemId, level]');
  });

  it('süre dayanağı bayatlamaz: 1,9 s + 3,7 s sunucuda, ≈6,1 s iOS\'ta yazılı', () => {
    const cfg = yorumsuz(oku('src/features/lfa/lfa.config.ts'));
    expect(sayi(cfg, /DECAY_WINDOW_MS:\s*(\d+)/)).toBe(1900);
    expect(sayi(cfg, /OMEGATSU_PHASE_MS:\s*(\d+)/)).toBe(3700);
    // Bu üçlü iOS'ta YORUM olarak yaşar — bilerek ham okunur; kod iddiası değildir.
    const ios = okuIos('CryptoHighway/Components/LFAGame/DropMultiplierLockedOverlayHost.swift');
    expect(ios).toContain('1.9s');
    expect(ios).toContain('3.7s');
    expect(ios).toContain('6.1s');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('YASA-5 · SAYAÇ MÜHRÜ DELMEZ', () => {
  it('sayaç KENDİ satırında doğar; mühürlü ve paraya komşu kaynaklar yasak', () => {
    for (const y of ['lfa.peakCombo', 'lfa.bestScore', 'gildedAt', 'masteryCount']) {
      expect(YASAK_SAYAC_KAYNAKLARI).toContain(y);
    }
    expect(SAYAC_ANAHTARI.startsWith('array.')).toBe(true);
    expect(YASAK_SAYAC_KAYNAKLARI).not.toContain(SAYAC_ANAHTARI);
  });

  it('mühür GERÇEK: user-record defteri "EKONOMİYE DOKUNMAZ" der (mühür yorumda yaşar, ham okunur)', () => {
    const defter = oku('src/features/user/user-record.service.ts');
    expect(defter).toContain('EKONOMİYE DOKUNMAZ');
  });

  it('modül SAF: içerik yalnız kanal haritasını import eder; ikisi de prisma/redis bilmez', () => {
    const icerik = yorumsuz(oku(ICERIK_DOSYASI));
    const importlar = [...icerik.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1]);
    expect(importlar.length).toBeGreaterThan(0);
    for (const i of importlar) expect(i.endsWith('kanal-haritasi')).toBe(true);
    // 'prisma/schema.prisma' bir VERİ dizesidir (substrat kanıtı) — yasak olan
    // import ve `prisma.` çağrısıdır, kelimenin kendisi değil.
    expect(icerik).not.toMatch(
      /from\s+'[^']*(user-record|core\/config\/db|core\/config\/redis|@prisma\/client)'/,
    );
    expect(icerik).not.toMatch(/\bprisma\.\w|redisClient|\.findMany\(|\.update\(/);
    const harita = yorumsuz(oku('src/features/user/item/kanal-haritasi.ts'));
    expect(harita).not.toMatch(/from\s+'[^']*(core\/config\/db|core\/config\/redis|@prisma\/client)'/);
    expect(harita).not.toMatch(/\bprisma\.\w|redisClient/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('YASA-6 · YASAK DİL', () => {
  it('yedi sözlük; hiçbiri boş; çapaları yerinde (sözlük boşaltılarak yeşil kalınamaz)', () => {
    expect(YASAK_SOZLUKLER.length).toBe(7);
    for (const s of YASAK_SOZLUKLER) expect(s.length).toBeGreaterThanOrEqual(4);
    for (const y of ['last chance', 'son şans', 'countdown']) expect(YASAK_ACILIYET).toContain(y);
    for (const y of ["don't worry", 'merak etme']) expect(YASAK_SAKINLESTIRME).toContain(y);
    for (const y of ['multiplier', 'bonus', 'çarpan']) expect(YASAK_CARPAN).toContain(y);
    for (const y of ['buy', 'store', 'mağaza']) expect(YASAK_MAGAZA).toContain(y);
    for (const y of ['auto deploy', 'otomatik kur']) expect(YASAK_OTOMATIK).toContain(y);
    for (const y of ['preset', 'loadout', 'quick deploy']) expect(YASAK_REFERANS_IP).toContain(y);
    for (const y of ['the standing', 'the oath']) expect(YASAK_TUTULMUS_AD).toContain(y);
  });

  it('oyuncunun gördüğü/duyduğu hiçbir metin yasak sözlüklere değmez', () => {
    const metinler = oyuncuMetinleri();
    expect(metinler.length).toBeGreaterThanOrEqual(20);
    for (const metin of metinler) {
      expect(metin.trim().length).toBeGreaterThan(0);
      const kucuk = metin.toLocaleLowerCase('en-US');
      for (const sozluk of YASAK_SOZLUKLER) {
        for (const yasak of sozluk) expect(kucuk).not.toContain(yasak);
      }
    }
  });

  it('oyuncunun yazdığı ad: boş/uzun/tutulmuş reddedilir, kendi adı geçer', () => {
    expect(AD_TAVANI).toBe(24);
    expect(duzenAdiGecerliMi('   ')).toEqual({ gecerli: false, kusur: 'BOS_AD' });
    expect(duzenAdiGecerliMi('a'.repeat(AD_TAVANI + 1))).toEqual({ gecerli: false, kusur: 'COK_UZUN' });
    expect(duzenAdiGecerliMi('The Standing')).toEqual({ gecerli: false, kusur: 'TUTULMUS_AD' });
    expect(duzenAdiGecerliMi('Sabah düzeni')).toEqual({ gecerli: true });
    expect(duzenAdiGecerliMi('Market günü')).toEqual({ gecerli: true });
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('YASA-7 · AD TEK', () => {
  it('kanonik ad "THE ARRAY" / "DÜZEN"; başlık metni adın kendisi', () => {
    expect(AD_EN).toBe('THE ARRAY');
    expect(AD_TR).toBe('DÜZEN');
    const baslik = METINLER.find((m) => m.rol === 'BASLIK');
    expect(baslik?.enMetin).toBe(AD_EN);
    expect(baslik?.trMetin).toBe(AD_TR);
  });

  it('"THE ARRAY" sunucu kaynağında başka hiçbir şeyin adı değil', () => {
    const dosyalar = tsDosyalari(path.join(KOK, 'src'));
    expect(dosyalar.length).toBeGreaterThan(100);
    const yabanci = dosyalar.filter(
      (d) => !d.endsWith(ICERIK_DOSYASI) && fs.readFileSync(d, 'utf8').includes(AD_EN),
    );
    expect(yabanci).toEqual([]);
  });

  it('"THE STANDING" tutulmuş: şemada TmeStandAttempt var ve ad yasak sözlükte', () => {
    const sema = yorumsuz(oku('prisma/schema.prisma'));
    expect(sema).toContain('model TmeStandAttempt');
    expect(YASAK_TUTULMUS_AD).toContain('the standing');
    expect(YASAK_TUTULMUS_AD).not.toContain('the array');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('YASA-8 · HAREKET DÜRÜST (ölçülmeden maliyet eklenmez)', () => {
  const swift = yorumsuz(okuIos('CryptoHighway/Extensions&Enums/RDLMotion.swift'));
  /**
   * `static let X: Animation = .easeOut(duration: 0.22)` → { X: 0.22 }
   *
   * 🔴 2026-09-17 (21.270) — ÇAPA TAZELENDİ, YASA DEĞİŞMEDİ. 21.238'de
   *    süreler İSİMLENDİ (`.easeOut(duration: revealSuresi)`) — bir töreni
   *    vuruşlara bölmek için süreye ADLA erişmek gerekiyordu. Çıplak sayı
   *    arayan ayna o günden beri sessizce `undefined` okuyordu. Artık ad
   *    çözülüyor: çapa TOKEN ADI, satırın yazım şekli değil.
   */
  const sabitSureler = new Map<string, number>(
    [...swift.matchAll(/static let (\w+):\s*Double\s*=\s*([\d.]+)/g)].map((m) => [
      m[1],
      Number(m[2]),
    ]),
  );
  const sureler = new Map<string, number>();
  for (const m of swift.matchAll(/static let (\w+): Animation = \.\w+\(duration: ([\w.]+)\)/g)) {
    const deger = /^[\d.]+$/.test(m[2]) ? Number(m[2]) : sabitSureler.get(m[2]);
    if (deger !== undefined) sureler.set(m[1], deger);
  }
  const animasyonTokenlari = new Set(
    [...swift.matchAll(/static let (\w+): Animation/g)].map((m) => m[1]),
  );
  const stagger = Number(swift.match(/static let stagger: Double = ([\d.]+)/)![1]);
  const capraz = Number(swift.match(/return \.easeInOut\(duration: ([\d.]+)\)/)![1]);

  it('her kalem RDLMotion sözlüğünden ve honest/akici kapısından geçer', () => {
    expect(HAREKET.length).toBeGreaterThanOrEqual(3);
    expect(animasyonTokenlari.size).toBeGreaterThanOrEqual(5);
    for (const h of HAREKET) {
      expect(h.token === 'stagger' || animasyonTokenlari.has(h.token)).toBe(true);
      expect(['honest', 'akici']).toContain(h.kapi);
    }
    const icerik = yorumsuz(oku(ICERIK_DOSYASI));
    expect(icerik).not.toContain('withAnimation(');
  });

  it('kare bütçesi token süresinden TÜRETİLİR — elle yazılmış milisaniye yok', () => {
    for (const h of HAREKET) {
      if (h.token === 'stagger') {
        expect(h.kareButcesiMs).toBe(Math.round(stagger * 1000 * (YUVA_NOLARI.length - 1)));
      } else {
        const sure = sureler.get(h.token);
        expect(sure).toBeDefined();
        expect(h.kareButcesiMs).toBe(Math.round(sure! * 1000));
      }
      expect(h.dayanak.length).toBeGreaterThan(40);
    }
  });

  it('Reduce Motion hâli dürüst: yol alan kalem çapraz geçişe iner, yol almayan AYNEN kalır', () => {
    expect(capraz).toBe(0.12);
    for (const h of HAREKET) {
      expect(h.reduceMotionHali.length).toBeGreaterThan(40);
      if (h.kapi === 'akici') {
        expect(h.reduceMotionHali).toContain(String(capraz));
      } else {
        expect(h.reduceMotionHali).toContain('Aynen');
        expect(`${h.dayanak} ${h.reduceMotionHali}`).toContain('travel=false');
      }
    }
  });

  it('yaşam döngüsü sonlu: her kalem biter, sürekli çizim YOK', () => {
    for (const h of HAREKET) {
      expect(h.surekliCizim).toBe(false);
      expect(h.yasamDongusu).toMatch(/biter|durur|sonlanır/);
      expect(`${h.dayanak} ${h.yasamDongusu}`).not.toMatch(/repeatForever|TimelineView|Canvas/);
    }
  });

  it('ölçülmemiş parlama PARK\'ta ve 8.33 ms tabanı adıyla anılıyor', () => {
    const parlama = PARK.find((p) => p.kimlik === 'parlama');
    expect(parlama).toBeDefined();
    expect(parlama!.sebep).toContain('PARK-OLCUM');
    expect(parlama!.sebep).toContain('8.33 ms');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('YASA-9 · UX ERİŞİLEBİLİR', () => {
  it('≥44pt · ≤2 dokunuş · VoiceOver rolünü söyler · boş durum iki dilli', () => {
    expect(UX.length).toBeGreaterThanOrEqual(4);
    for (const u of UX) {
      expect(u.hedefAlaniPt).toBeGreaterThanOrEqual(44);
      expect(u.dokunusSayisi).toBeGreaterThanOrEqual(1);
      expect(u.dokunusSayisi).toBeLessThanOrEqual(2);
      expect(u.voiceOver.endsWith(u.voiceOverRolu === 'DUGME' ? 'Button.' : 'Text.')).toBe(true);
      expect(u.bosDurumEN.trim().length).toBeGreaterThan(0);
      expect(u.bosDurumTR.trim().length).toBeGreaterThan(0);
      expect(u.yuzey.startsWith('Activity › Equipment')).toBe(true);
    }
    const giris = UX.find((u) => u.kimlik === 'giris');
    expect(giris?.dokunusSayisi).toBe(1);
    expect(giris?.voiceOverRolu).toBe('DUGME');
  });

  // 2026-12-03 iOS 1.3.1 P2: ekipmanın 3 karosu Activity'nin zincir şeridine
  // (I LFA · II Terminal · III Pro halkaları) taşındı; halka yuva durumunu AYNI
  // kaynaktan (`lfaVM.badgeSlot`) okur. Yasa değişmedi — giriş Activity'de GERÇEK
  // olmalı — yalnız yüzeyin adı iki biçimden biri olabilir (canlı 1.3 / 1.3.1).
  it('giriş yüzeyi GERÇEK: ekipman girişi iOS\'ta yaşıyor ve Activity\'ye bağlı', () => {
    const dosya = 'CryptoHighway/NewComponents/Activity/LFAEquipmentSection.swift';
    expect(fs.existsSync(path.join(IOS_KOK, dosya))).toBe(true);
    const activity = yorumsuz(okuIos('CryptoHighway/View/Main/Activity/ActivityView.swift'));
    const eskiKaro = activity.includes('LFAEquipmentSection');
    const seritYolu = 'CryptoHighway/NewComponents/Activity/ActivityZincirSeridi.swift';
    const serit =
      activity.includes('ActivityZincirSeridi') &&
      fs.existsSync(path.join(IOS_KOK, seritYolu)) &&
      yorumsuz(okuIos(seritYolu)).includes('badgeSlot(forSlot:');
    expect(eskiKaro || serit).toBe(true);
  });

  it('örnek adlar DÜZEN DEĞİL: parça taşımaz, iki dilli', () => {
    expect(ORNEK_ADLAR.length).toBeGreaterThanOrEqual(3);
    for (const o of ORNEK_ADLAR) {
      expect(o.yuvalar.length).toBe(0);
      expect(o.en.trim().length).toBeGreaterThan(0);
      expect(o.tr.trim().length).toBeGreaterThan(0);
      expect(duzenAdiGecerliMi(o.en)).toEqual({ gecerli: true });
      expect(duzenAdiGecerliMi(o.tr)).toEqual({ gecerli: true });
    }
  });

  it('her boşluk sebebi ve her kurulum dalı ADLI ve iki dilli; sayı yer tutucuları yerinde', () => {
    expect(Object.keys(BOSLUK_METNI).sort()).toEqual(['PARCA_YOK', 'SEVIYE_KAYDI']);
    for (const b of Object.values(BOSLUK_METNI)) {
      expect(b.en.trim().length).toBeGreaterThan(0);
      expect(b.tr.trim().length).toBeGreaterThan(0);
    }
    for (const k of Object.values(KURULUM_METNI)) {
      for (const dil of [k.en, k.tr]) {
        expect(dil).toContain('{k}');
        expect(dil).toContain('{t}');
      }
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
describe('YASA-10 · RED/PARK SEBEPSİZ OLMAZ', () => {
  it('her park kalemi adlı ve gerekçeli; kimlikler tekil', () => {
    expect(PARK.length).toBeGreaterThanOrEqual(5);
    expect(new Set(PARK.map((p) => p.kimlik)).size).toBe(PARK.length);
    for (const p of PARK) {
      expect(p.ne.length).toBeGreaterThan(20);
      expect(p.sebep.length).toBeGreaterThan(60);
    }
    for (const k of ['ucuncuSira', 'depolama', 'sayacSatiri', 'acilisToreni', 'parlama']) {
      expect(PARK.some((p) => p.kimlik === k)).toBe(true);
    }
  });

  it('üçüncü sıranın parkı ÖLÇÜLMÜŞ: sezon kanalı gerçekten bayrak arkasında', () => {
    const park = PARK.find((p) => p.kimlik === 'ucuncuSira')!;
    expect(park.sebep).toContain('SEASON_TIER');
    expect(KANAL_DEFTERI.SEASON_TIER.talep).toBe('BAYRAK');
    expect(KANAL_DEFTERI.SEASON_TIER.bayrak).toBe('SEASON_ENABLED');
    expect(KULLANILAN_KANALLAR).not.toContain('SEASON_TIER');
  });

  it('kopyalanmayan her kalem NİYE taşır; Auto Deploy reddi çözücüyle çapalı', () => {
    expect(KOPYALANMAYACAKLAR.length).toBeGreaterThanOrEqual(5);
    for (const k of KOPYALANMAYACAKLAR) {
      expect(k.ne.length).toBeGreaterThan(20);
      expect(k.niye.length).toBeGreaterThan(40);
    }
    const auto = KOPYALANMAYACAKLAR.find((k) => k.ne.includes('Auto Deploy'));
    expect(auto).toBeDefined();
    expect(auto!.niye).toContain('OTOMATIK_KURULUM = false');
    expect(auto!.niye).toContain('duzenCoz');
  });
});
