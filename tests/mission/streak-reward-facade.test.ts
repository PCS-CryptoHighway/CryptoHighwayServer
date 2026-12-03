/**
 * GÜNLÜK STREAK ÖDÜLÜ — ekonomi fasadından geçer (2026-08-21)
 *
 * ═══ KAPATILAN KUSUR ═════════════════════════════════════════════════════
 * `mission.progress.service` P1X'i DOĞRUDAN yazıyordu
 * (`p1xBalance: { increment }` + `memoryCorePoolBalance.upsert`), yani
 * `EconomyService`in üç garantisinin ÜÇÜ DE atlanıyordu:
 *   1. idempotency anahtarı YOK  → aynı gün ikinci çağrı ikinci kez ödeyebilirdi
 *   2. `EconomyMutation` audit satırı YOK → bu P1X'in nereden geldiği sorulamıyordu
 *   3. P1X-satılmaz invaryantı hiç sorulmuyordu
 *
 * Fasadın KENDİ başlığı bunu zaten yasaklıyordu: *"TÜM grant/mutasyon yolları
 * buradan geçer"* ve *"önce grant'ler (para basan yollar) tek kapıya alınır."*
 * `EconomyMutationKind` listesinde DAILY_RETURN, DAILY_CHALLENGE, QUEST vardı —
 * STREAK yoktu. Kural yazılmış, bu yolda uygulanmamıştı.
 *
 * PROD ÖLÇÜMÜ: `EconomyMutation` 167 satır, STREAK izli **0**. Bu ödül hattı
 * denetim defterinde HİÇ görünmüyordu.
 *
 * ═══ NEDEN LFA TAP'İ FASADA GİRMEZ — bu tutarsızlık DEĞİL ═══════════════
 * Saniyede ~15 tap için audit satırı yazmak ölçüm değil YÜKTÜR. Fasad "hasat"ı
 * tanır (`LFA_HARVEST`), her vuruşu değil. Streak ödülü ise günde BİR kez
 * doğan, oyuncunun HAKKI olan bir grant — tam da fasadın tanımladığı sınıf.
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ══════════════════════════════════════════════════
 * 1. 🔴 Ödül `applyMutationTx` üzerinden gider (audit satırı doğar).
 * 2. 🔴 `pool: 'MAIN'` KORUNUR — fasadın varsayılanı ACTIVITY'dir; sessiz havuz
 *    değişimi bakiyeyi başka bir cebe yazardı.
 * 3. idempotencyKey gün başına deterministik.
 * 4. MemoryCore yoksa ödeme kesilir ama STREAK İLERLEMESİ YAŞAR (fasad hata
 *    atsaydı Serializable transaction'ın tamamı düşerdi).
 */
import fs from 'fs';
import path from 'path';

// 🔴 YOL TEST DOSYASININ KONUMUNDAN (2026-12-03 · onarım S-seri). `process.cwd()`
// jest'in koşturulduğu dizindir, sınanan ağaç DEĞİL: paralel çalışma ağacı
// `npm run test:izole -- … --rootDir <ağaç>` ile koşunca cwd ANA depodur ve
// nöbet dalın değil ana deponun dosyasını okur — dalda sökülen bir kural yeşil
// kalır (ölçüldü: CWD_KANIT = ana depo). `__dirname` daima bu dosyanın ağacıdır.
const KOK = path.join(__dirname, '../..');
const KAYNAK = path.join(KOK, 'src/features/mission/mission.progress.service.ts');
const FASAD = path.join(KOK, 'src/features/memoryCore/economy.service.ts');

function koduAyikla(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map(l => {
      const i = l.indexOf('//');
      if (i < 0) return l;
      const once = l.slice(0, i);
      return (once.match(/'/g) ?? []).length % 2 === 1 ? l : once;
    })
    .join('\n');
}

const hamKaynak = fs.readFileSync(KAYNAK, 'utf-8');
const kod = koduAyikla(hamKaynak);
const fasad = koduAyikla(fs.readFileSync(FASAD, 'utf-8'));

/** Streak ödülünün yazıldığı blok — `dailyP1xReward !== '0'` dalı. */
function odulBlogu(): string {
  const bas = kod.indexOf("if (dailyP1xReward !== '0')");
  expect(bas).toBeGreaterThan(-1); // vakum: blok gerçekten bulundu
  return kod.slice(bas, bas + 1800);
}

describe('Streak ödülü — ekonomi fasadından geçer', () => {
  it('🔴 VAKUM KORUMASI: kaynak okundu ve yorum sökücü kör değil', () => {
    expect(hamKaynak.length).toBeGreaterThan(3000);
    expect(kod).toMatch(/computeDailyStreakP1xReward/);
    // Yorumda geçen bir çağrı "uygulanmış" sayılmamalı:
    expect(koduAyikla("// await applyMutationTx(tx, { kind: 'X' })")).not.toMatch(/applyMutationTx/);
    // Fasad da gerçekten okundu:
    expect(fasad).toMatch(/export async function applyMutationTx/);
  });

  it('🔴 ÖDÜL FASADDAN GEÇER — doğrudan bakiye yazımı KALMADI', () => {
    const blok = odulBlogu();
    expect(blok).toMatch(/applyMutationTx\(tx,/);
    expect(blok).toMatch(/kind:\s*'STREAK_DAILY_REWARD'/);
    // Eski hâlin imzası: doğrudan increment. Geri gelirse bu kırılır.
    expect(blok).not.toMatch(/p1xBalance:\s*\{\s*increment/);
    expect(blok).not.toMatch(/memoryCorePoolBalance\.upsert/);
  });

  it('🔴 POOL "MAIN" KORUNDU — fasadın varsayılanı ACTIVITY, sessiz kayma olmaz', () => {
    // Bu satır düşerse ödül BAŞKA BİR CEBE yazılır ve kimse fark etmez:
    // toplam bakiye aynı görünür, havuz kırılımı bozulur.
    expect(odulBlogu()).toMatch(/pool:\s*'MAIN'/);
  });

  it('IDEMPOTENCY ANAHTARI gün başına deterministik', () => {
    const blok = odulBlogu();
    expect(blok).toMatch(/idempotencyKey:\s*`streak-daily:\$\{userId\}:/);
    // Gün anahtarı UTC gün başından türemeli — yerel saat kullanılırsa
    // gün sınırı oyuncudan oyuncuya kayar.
    expect(blok).toMatch(/today\.toISOString\(\)\.slice\(0,\s*10\)/);
  });

  it('MEMORYCORE YOKSA ödeme kesilir ama STREAK İLERLEMESİ YAŞAR', () => {
    const blok = odulBlogu();
    // Fasad çağrısı `if (mc)` dalının İÇİNDE olmalı; dışına çıkarsa fasad
    // hata atar ve Serializable transaction'ın TAMAMI düşer.
    const mcIdx = blok.indexOf('if (mc)');
    const cagriIdx = blok.indexOf('applyMutationTx(tx,');
    expect(mcIdx).toBeGreaterThan(-1);
    expect(cagriIdx).toBeGreaterThan(mcIdx);
    // `dailyP1xReward = '0'` blokta artık İKİ kez geçer (2026-12-03: replay
    // dalı da sıfırlar). Blok genelinde varlık sorgusu, bu daldaki sıfırlama
    // silinse de yeşil kalırdı — sıfırlama EKSİK-ÇEKİRDEK dalının kendisinde aranır.
    const eksikIdx = blok.indexOf('streak.dailyReward.memoryCoreMissing');
    expect(eksikIdx).toBeGreaterThan(-1);
    expect(blok.slice(eksikIdx, eksikIdx + 200)).toMatch(/dailyP1xReward = '0'/);
  });

  it('🔴 FASAD bu türü TANIYOR — bilinmeyen kind sessizce geçmez', () => {
    expect(fasad).toMatch(/'STREAK_DAILY_REWARD'/);
    // Ve tür birliğinin parçası (yalnız yorumda geçmiyor):
    const birlik = fasad.slice(
      fasad.indexOf('EconomyMutationKind ='),
      fasad.indexOf('EconomyMutationSource ='),
    );
    expect(birlik).toMatch(/'STREAK_DAILY_REWARD'/);
  });
});
