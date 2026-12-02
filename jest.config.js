/* eslint-disable */

/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['**/*.test.ts'],
  // 🔴 YEDEK KOPYA BİR SÜİT DEĞİLDİR (2026-09-12). `.yedek/` altındaki
  //    dosyalar bir mutasyon/taşıma turundan kalan KOPYALARDIR; göreli
  //    import'ları artık var olmayan yollara bakıyor ve süit İMPORT'ta
  //    çöküyor. Çöken bir süit "kırmızı düştü" bile sayılmaz — iddiaları
  //    KAYBOLUR. Canlı karşılıkları `tests/kozmetik/` altında duruyor ve
  //    koşuyor; burada dışlanan şey bir yasa değil bir ARTIKTIR.
  //
  // 🔴 ÇALIŞMA AĞACI KOPYASI DA BİR SÜİT DEĞİLDİR (2026-12-03). Paralel
  //    oturumlar `<rootDir>/.claude/worktrees/<ad>/` altında deponun TAM
  //    kopyasını tutar (.gitignore'da; ölçüm `jest --listTests`: 2414 süit,
  //    1924'ü bu kopyalardı — ana depo 490). Kopya süit KENDİ ağacının
  //    `src/`unu yükler, ama `tests/setup/test-teardown.ts` `../../src/...`
  //    yollarını ANA depoya göre çözer: kopyanın BullMQ kuyruğu module-scope
  //    `new Queue(...)` ile açtığı ioredis soketi (::1:6379) HİÇ kapanmaz ve
  //    jest "did not exit" ile sonsuza dek asılı kalır. Ölçüldü:
  //    `tests/sockets/ws-acilis-fiyat.test.ts` yolu 3 süite eşleşiyordu
  //    (ana + 2 kopya); ana kopya tek başına 0 açık handle ile çıkıyor, her
  //    çalışma ağacı kopyası tek başına 60 sn'de zaman aşımına düşüyor (tek
  //    handle: Socket → :6379). Deploy kapısı (`scripts/test-gate.sh`)
  //    `--forceExit`siz tüm süiti koştuğu için bu, yayını kilitliyordu — ve
  //    kapı BAŞKA dalların kodunu ölçüyordu.
  //    `<rootDir>` ile çapalı: jest bir çalışma ağacının İÇİNDEN koşunca
  //    rootDir o ağaçtır ve kendi süitleri dışlanmaz.
  //    MUTASYON: bu girdi sökülünce aynı komut "3 passed · 6 passed · did not
  //    exit" ile 90 sn'de zaman aşımına düşüyor; girdiyle 1 süit, ~7 sn, rc 0.
  testPathIgnorePatterns: ['/node_modules/', '/\\.yedek/', '/yedek/', '<rootDir>/\\.claude/'],
  // Aynı kopyaların `__mocks__/nodemailer.ts`leri haste haritasında her koşuda
  // "duplicate manual mock found" uyarısı basıyordu (7 satır); modül çözücü
  // de o ağaçları görmez. (Tek başına süitleri de dışlar — yukarıdaki girdi
  // yine de tutulur: süit dışlamanın ADI orasıdır.)
  modulePathIgnorePatterns: ['<rootDir>/\\.claude/'],
  setupFiles: ['<rootDir>/tests/setup/test-env.ts'],
  setupFilesAfterEnv: ['<rootDir>/tests/setup/test-teardown.ts'],
  moduleFileExtensions: ['ts', 'js'],
  maxWorkers: 1,
  clearMocks: true,
  /* GERÇEKÇİ TIMEOUT — 60_000'den 15_000'e.
   * Ölçüm: suite'teki EN YAVAŞ tek test 431 ms; 5 sn üstünde tek test YOK.
   * 60 sn'lik tavan, asılı kalan bir testi 60 sn boyunca "çalışıyor" gösterip
   * teşhisi geciktiriyordu — ~35x güvenlik payı hâlâ fazlasıyla yeterli.
   * Ağır seed yapan hook'lar kendi `}, 60000)` / `}, 120000)` değerini
   * zaten AYRICA veriyor; onlar etkilenmez. */
  testTimeout: 15000,
  coverageDirectory: 'coverage',
  collectCoverageFrom: ['src/**/*.ts', '!src/**/*.test.ts'],
  /* KAPSAM TABANI (cırcır/ratchet) — ÖLÇÜLEN değerin hemen ALTINA sabitlendi.
   * Ölçüm (bu commit, `npm run test:coverage`):
   *   statements 44.30% · branches 27.99% · functions 32.95% · lines 43.73%
   * Eşik YOKKEN kapsam sessizce erozyona uğrayabiliyordu. Bu taban bir HEDEF
   * değil, GERİ GİDİŞ ALARMI: kapsam düşerse `test:coverage` KIRILIR.
   * Yükseldikçe bu sayılar da yükseltilmelidir. */
  coverageThreshold: {
    global: {
      statements: 43,
      branches: 27,
      functions: 32,
      lines: 42,
    },
  },
  /* TİP KONTROLÜ AÇIK — `diagnostics: false` KALDIRILDI.
   *
   * Neden: `tsconfig.json` zaten `tests/**` klasörünü `exclude` ediyor, yani
   * `npm run build` ve `npm run check:types` test kodunu HİÇ görmüyordu.
   * ts-jest'te de `diagnostics: false` olunca test kodu ÜÇ yerde birden tip
   * denetimsizdi: yanlış cast, silinmiş Prisma alanı, yanlış imza — hepsi
   * sessizce "yeşil" geçiyordu. (Denetimde bu ayarın 9 gerçek tip hatasını
   * sakladığı ölçüldü; 8'i `usdBalance`/`usdAmount` gibi ŞEMADAN KALKMIŞ
   * alanlara yazan seed dosyalarındaydı.)
   *
   * Artık tip hatası testi KIRAR. Bu kasıtlı olarak zorlaştırıcıdır. */
  transform: {
    '^.+\\.tsx?$': ['ts-jest', {}],
  },
  moduleNameMapper: {
    '^nodemailer$': '<rootDir>/__mocks__/nodemailer.ts',
  },
  reporters: [
    'default',
    [
      'jest-html-reporters',
      {
        publicPath: './reports',
        filename: 'report.html',
        pageTitle: 'Test Report',
        expand: true, // suite'leri açık başlat
        includeFailureMsg: true, // hata mesajlarını göster
        includeConsoleLog: true, // console.log çıktısını ekle
      },
    ],
  ],
};
