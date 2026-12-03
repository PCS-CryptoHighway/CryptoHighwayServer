import prisma from '../../core/config/db';
import logger from '../../core/config/logger';
import { CreateUserCommand, UpdateUserCommand } from './user.types';
import { HttpError } from '../../core/types/error';
import { updateUserCommandSchema } from './user.schema';
import { validate } from '../../utils/validate';
import { prismaProblems } from '../../utils/problems';
import { ListItemRequest } from '../../core/types/schema';
import { NotificationTopic, Prisma } from '@prisma/client';
// `prismaProblems` ile AYNI sınıf kimliği kullanılır; iki farklı modül
// kopyasından gelen iki ayrı sınıf `instanceof` kontrolünü sessizce bozardı.
import { PrismaClientKnownRequestError } from '@prisma/client/runtime/library.js';
import { ensurePermission, hasRole } from '../../core/services/permission.service';
import { assignRole } from '../role/role.service';
import { createMemoryCore, getMemoryCoreByUserId } from '../memoryCore/memoryCore.service';
import { buildWhere } from '../../utils/filter-parser';
import { buildOrderBy } from '../../utils/deployment-by';
import { USER_CURSOR_DEFAULTS, USER_SORT_CFG } from './user.config';
import { listWithCursorKeyset } from '../../utils/cursor-helper';
import {
  createOrUpdateUserNotificationPreference,
  DEFAULT_ALLOWED_TOPICS,
} from '../notification/preference/preference.service';
import { sendRewardEvent } from '../reward/reward.queue';
import { getSecureContext } from '../../core/config/context';
import { kilitlenmedeBastan, purgeFklessUserRows, silinecekPozisyonlariKilitle } from './guest-prune.service';
import { getDefaultAvatar, isAllowedAvatarUrl } from '../avatar/avatar.service';
import admin from '../../core/config/firebase';
import { purgeLfaTrace } from '../lfa/lfa.leaderboard';

export async function createUser(data: CreateUserCommand) {
  try {
    logger.info('user.create.start', { data });
    const result = await prisma.$transaction(async tx => {
      const user = await tx.user.create({
        data: {
          ...data,
          // N-15: kullanıcıdan gelen URL oyunun KENDİ avatar deposundan
          // değilse sessizce varsayılana düşülür (kayıt akışı kırılmaz).
          avatarUrl:
            data.avatarUrl && isAllowedAvatarUrl(data.avatarUrl)
              ? data.avatarUrl
              : getDefaultAvatar,
        },
      });
      logger.info('user.created', { user });
      await assignRole({ userId: user.id, roleName: 'USER', assignedBy: user.id }, tx);
      await createMemoryCore(user.id, tx);

      // Not: Early adopter Basic subscription grant'ı `handleUserCreated` → `tryGrantEarlyUserReward`
      // üzerinden çalışır (features/reward/early-user-reward.service.ts). Burada ayrı grant yolu YOK.
      // EarlyUserReward tablosu unique(userId) ile idempotency sağlar; tx.user.count() kullanmıyoruz
      // (race-safe değildi, duplicate yol yaratıyordu).

      logger.info('user.create.end');
      return { data: user, created: true };
    });
    createOrUpdateUserNotificationPreference({
      userId: result.data.id,
      pushEnabled: true,
      locale: 'tr-TR',
      timezone: 'Europe/Istanbul',
      // 🔴 ELLE LİSTE KALDIRILDI (2026-08-22) — içinde `MARKETING` vardı ve
      // `preference.service`in 2026-08-21'de verdiği KVKK/İYS kararını sessizce
      // geçersiz kılıyordu: o karar yalnız "kayıtlı tercih YOKKEN" dalını
      // kapatmıştı, bu satır ise kayıt anında açık bir tercih satırı yazıyordu.
      // Sonuç: karar verildikten sonra doğan her kullanıcı da pazarlamaya
      // açıktı ve hiçbiri bunu SEÇMEMİŞTİ. Tek kaynak ithal edilir.
      allowedTopics: DEFAULT_ALLOWED_TOPICS,
    }).catch(error => {
      logger.error('user.create.notification.preference.error', { error });
    });

    // Yeni kullanıcı için reward kampanyasını tetikleyen event
    sendRewardEvent({ type: 'USER_CREATED', userId: result.data.id }).catch(error => {
      logger.error('user.create.reward.event.error', { error });
    });

    return result;
  } catch (error) {
    if (error instanceof HttpError) throw error;

    // İDEMPOTENT CREATE — NEDEN: İlk istek sunucuda BAŞARIYLA tamamlanmış ama
    // yanıt istemciye ulaşmamış olabilir (iOS 15 sn'de düşer, ağ kopabilir).
    // İstemci aynı Firebase jetonuyla tekrar denediğinde `tx.user.create`
    // benzersizlik ihlaliyle (P2002) patlıyor ve 409 dönüyordu. Sonuç:
    // Firebase hesabı VAR, DB kaydı VAR, ama istemci kaydı tamamlanmış
    // saymıyor → kullanıcı KALICI olarak kapıda kalıyordu.
    //
    // Ayrım noktası ihlal edilen alan değil, KAYDIN SAHİBİDİR: jetondan gelen
    // uid (`data.id`) ile zaten bir satır varsa bu bir TEKRAR denemedir ve
    // mevcut kayıt döner. Satır yoksa çakışma başkasının kullanıcı adı/e-posta
    // kaydıyladır ve 409 GERÇEK bir çakışmadır — olduğu gibi kalır.
    if (error instanceof PrismaClientKnownRequestError && error.code === 'P2002') {
      const existing = await prisma.user.findUnique({ where: { id: data.id } });
      if (existing) {
        logger.info('user.create.idempotent_replay', {
          id: existing.id,
          target: error.meta?.target,
        });
        return { data: existing, created: false };
      }
    }

    throw prismaProblems(error, 'User');
  }
}

export async function getUser(id: string) {
  try {
    logger.debug('user.get.start', { id });
    const isAdmin = hasRole('ADMIN');
    if (!isAdmin && id !== getSecureContext()?.userId) {
      throw new HttpError(403, 'Forbidden', { reason: 'NOT_ALLOWED' });
    }
    // FIX (audit MEDIUM): lastLoginAt yalnızca kullanıcı KENDİ kaydını çekerken güncellenir.
    // Önceden her GET'te güncelleniyordu → admin başka kullanıcıyı görüntülediğinde o
    // kullanıcının lastLoginAt'i bozuluyordu (salt-okuma üzerinde yan-etki).
    const isSelf = id === getSecureContext()?.userId;

    // Kullanıcı var mı kontrol et — yoksa 404
    const exists = await prisma.user.findUnique({ where: { id }, select: { id: true } });
    if (!exists) {
      throw new HttpError(404, 'User not found');
    }

    const includeRels = {
      userRoles: { include: { role: true } },
      userSubscriptions: { include: { subscriptionPlan: true } },
    };
    const user = isSelf
      ? await prisma.user.update({
          where: { id },
          data: { lastLoginAt: new Date() },
          include: includeRels,
        })
      : await prisma.user.findUnique({ where: { id }, include: includeRels });
    if (!user) {
      throw new HttpError(404, 'User not found');
    }
    logger.info('user.get.success', { id: user.id });

    const formattedUser = {
      ...user,
      roles: user.userRoles.map(ur => ur.role.name),
      subscriptions: user.userSubscriptions.map(sub => ({
        id: sub.id,
        planName: sub.subscriptionPlan.name,
        status: sub.status,
        startsAt: sub.startsAt,
        expiresAt: sub.expiresAt,
        isAutoRenewing: sub.isAutoRenewing,
        tierLevel: sub.subscriptionPlan.tierLevel,
      })),
    };

    // Remove the raw relation from the response
    const { userRoles, userSubscriptions, ...userWithoutRelations } = formattedUser;

    return { data: { ...userWithoutRelations, subscriptions: formattedUser.subscriptions } };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'User');
  }
}

export async function updateUser(data: UpdateUserCommand) {
  // FIX (audit MEDIUM): 'updateFields' iki kez destructure ediliyordu (126 → 132 ile shadow)
  // ve 132'deki updateFields 'id'yi de içeriyordu → prisma update data'sına id sızıyordu.
  // Tek destructure: id + roles ayrı tutulur, updateFields ikisini de hariç bırakır.
  const { id, roles, ...updateFields } = data;
  try {
    const isAdmin = hasRole('ADMIN');
    if (!isAdmin && id !== getSecureContext()?.userId) {
      throw new HttpError(403, 'Forbidden', { reason: 'NOT_ALLOWED' });
    }
    logger.debug('user.update.start', { id: data.id });
    validate(updateUserCommandSchema, data);
    // N-15 (2026-08-11) — avatar yalnız oyunun KENDİ deposundan olabilir.
    // Şema `z.string().url()` idi: internetteki her URL kabul ediliyor ve
    // BAŞKA OYUNCULARA render ediliyordu (bkz. `bidderAvatarUrl`).
    // Burada `createUser`daki gibi sessizce varsayılana DÜŞÜLMEZ: oyuncu
    // bilinçli bir seçim gönderdi, reddedildiğini bilmeli (çıkmaz yok —
    // hata mesajı ne yapacağını söylüyor).
    if (updateFields.avatarUrl && !isAllowedAvatarUrl(updateFields.avatarUrl)) {
      logger.warn('user.update.avatar_rejected', { id: data.id, url: updateFields.avatarUrl });
      throw new HttpError(400, 'Avatar must be one of the in-game avatars', {
        reason: 'AVATAR_NOT_ALLOWED',
      });
    }
    // Güvenlik: `roles` yalnızca admin tarafından uygulanabilir. Aksi halde
    // self-ownership geçen herhangi bir kullanıcı kendi kaydında
    // roles:['SUPER_ADMIN'] gönderip yetki yükseltebilirdi (audit CRITICAL).
    if (roles && !isAdmin) {
      logger.warn('user.update.roles_change_denied_non_admin', {
        id: data.id,
        attemptedRoles: roles,
      });
    }
    const result = await prisma.user.update({
      where: { id: data.id },
      data: {
        ...updateFields, // Use updateFields here
        ...(roles && isAdmin
          ? {
              userRoles: {
                deleteMany: {},
                create: roles.map(roleName => ({
                  role: { connect: { name: roleName } },
                })),
              },
            }
          : {}),
      },
      include: { userRoles: { include: { role: true } } },
    });
    logger.info('user.update.success', { id, email: result.email });
    return { data: result };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'User');
  }
}

export async function deleteUser(id: string) {
  try {
    const isAdmin = hasRole('ADMIN');
    if (!isAdmin && id !== getSecureContext()?.userId) {
      throw new HttpError(403, 'Forbidden', { reason: 'NOT_ALLOWED' });
    }
    logger.debug('user.delete.start', { id });

    // 🔴 MALİ KAYIT ÖNCE ARŞİVLENİR, SONRA SİLİNİR (2026-08-21).
    //
    // `Purchase.user` `onDelete: Cascade` taşıyor; eskiden bu satır tek başına
    // satın alma kayıtlarını da götürüyordu. Gizlilik politikası §5 tam bunun
    // istisnasını yazıyor ("yasal, vergisel veya muhasebe yükümlülükleri için
    // tutmamız gereken sınırlı kayıtlar — örn. satın alma özetleri"), ama kod o
    // istisnayı hiç kullanmıyordu.
    //
    // Bedeli prod'da ölçüldü: 15 aboneliğin 1'i gerçek Apple işlem kimliği
    // taşıyor. O kullanıcı hesabını silseydi `originalTransactionId` kaybolur,
    // sonraki iade/yenileme webhook'u eşleşecek satır bulamazdı.
    //
    // ⚠ ARŞİV KİŞİSEL VERİ TAŞIMAZ — `userId` de, hash'i de yazılmaz. Silme
    // sözü tam olarak korunur; geriye yalnız Apple'ın kendi işlem kimlikleri,
    // tutar ve zaman kalır. Bu bir iade webhook'unu eşleştirmeye YETER, kişiye
    // geri götürmeye YETMEZ.
    //
    // Tek transaction: arşiv yazılamazsa silme de olmaz. Yarım hâl —
    // "kullanıcı gitti, kaydı da gitti" — tam kaçınılmak istenen sonuçtur.
    const pozisyonlarGitti = await kilitlenmedeBastan(() => prisma.$transaction(async tx => {
      const duyur = await silinecekPozisyonlariKilitle(tx, id);
      const satinAlmalar = await tx.purchase.findMany({
        where: { userId: id },
        select: {
          transactionId: true,
          originalTransactionId: true,
          provider: true,
          caravanItemId: true,
          topupId: true,
          packId: true,
          type: true,
          status: true,
          priceUsd: true,
          localPrice: true,
          localCurrency: true,
          isTest: true,
          createdAt: true,
        },
      });

      if (satinAlmalar.length > 0) {
        await tx.purchaseArchive.createMany({
          data: satinAlmalar.map(p => ({
            transactionId: p.transactionId,
            originalTransactionId: p.originalTransactionId,
            provider: p.provider,
            // Ne satıldığının izi — üçünden hangisi doluysa o. Kişiye değil
            // ÜRÜNE işaret eder.
            productRef: p.packId ?? p.topupId ?? p.caravanItemId ?? null,
            type: p.type,
            status: p.status,
            priceUsd: p.priceUsd,
            localPrice: p.localPrice,
            localCurrency: p.localCurrency,
            // Canlılık da taşınır: tutarı arşivleyip gerçek para olup
            // olmadığını arşivlememek, iade webhook'una sandbox işlemini
            // canlı gibi gösterirdi.
            isTest: p.isTest,
            purchasedAt: p.createdAt,
            reason: 'account_deleted',
          })),
        });
      }

      // 🔴 ÇÖZÜLMEMİŞ BORCUN KİMLİĞİ SİLİNİR, KAYDI KALIR (2026-08-21).
      //
      // `PurchaseIncident` BİLEREK `User` FK'sı taşımaz — "para alındı, ürün
      // yok" anının tek izidir ve hesap silinse bile yaşamalıdır. Ama o karar
      // bir boşluk yarattı ve ölçümle bulundu: şemada `userId` taşıyan 23
      // FK'sız tablodan 22'si `FKLESS_USER_TABLES`ta kayıtlıydı, BU DEĞİLDİ.
      // Yani hesap silindikten sonra satır oyuncunun kimliğiyle duruyordu ve
      // Gizlilik Politikası'nın "kişisel verileriniz kalıcı olarak silinir"
      // cümlesi bu satır için KARŞILIKSIZDI.
      //
      // Silmek borcun izini yok ederdi; tutmak taahhüdü çürütürdü. Üçüncü yol:
      // kimliksizleştirme. `transactionId`/`originalTransactionId` yaşar —
      // Apple tarafında eşleştirme onlarla yapılır — kişisel bağ kopar.
      //
      // ⚠ SIRA ÖNEMLİ: `user.delete`ten ÖNCE. Sonra çalışsaydı FK'sız olduğu
      // için yine bulurdu, ama aynı transaction içinde niyet açık okunmalı.
      const kimliksizlestirilen = await tx.purchaseIncident.updateMany({
        where: { userId: id },
        data: { userId: null },
      });

      // 🔴 FK'SIZ SATIRLAR — 22 TABLO, HESAP SİLİNSE DE KALIYORDU (2026-08-29).
      //
      // `prisma.user.delete` yalnız FK+Cascade taşıyan tabloları götürür.
      // `userId` taşıyıp FK TAŞIMAYAN 22 tablo (EconomyMutation ·
      // AnalyticsEvent · UiErrorLog · UserSegment · UserSeasonProgress …)
      // silmeden SONRA oyuncunun kimliğiyle duruyordu.
      //
      // Kural misafir budama yolunda 2026-08-09'dan beri ÇİVİLİYDİ; gerçek
      // hesap silme yolunda HİÇ YOKTU. Aynı kural, iki yüzey, biri açık —
      // bu deponun kayıtlı kusur ailesi ([[feedback_muhur_kapsami_tiptir]]).
      //
      // Gizlilik Politikası §5 "kişisel verileriniz kalıcı olarak silinir"
      // diyor; o cümle bu 22 tablo için KARŞILIKSIZDI.
      //
      // ⚠ SIRA: `user.delete`ten ÖNCE ve AYNI transaction içinde. Sonra
      // koşsaydı FK'sız oldukları için yine bulurdu, ama arada bir hata
      // "kullanıcı gitti, izi kaldı" hâlini kalıcılaştırırdı.
      const fksizSilinen = await purgeFklessUserRows(tx, id);

      await tx.user.delete({ where: { id } });

      logger.info('user.delete.archived', {
        userId: id,
        arsivlenenSatinAlma: satinAlmalar.length,
        appleIzliOlan: satinAlmalar.filter(p => p.originalTransactionId).length,
        kimliksizlestirilenOlay: kimliksizlestirilen.count,
        // Sayı BASILIYOR: "hiç satır yoktu" ile "süpürme koşmadı" aynı
        // şekle sahip olmasın ([[feedback_vakum_basari]]).
        fksizSilinen,
      });
      return duyur;
    }));
    pozisyonlarGitti();

    // 🔴 SİLME DB'NİN SINIRINDA DURUYORDU (2026-08-22).
    //
    // Buraya kadar olan her şey Postgres'tir. Oyuncunun kimliği ise DB dışında
    // İKİ yerde daha yaşıyordu ve bu fonksiyon ikisine de HİÇ dokunmuyordu:
    //
    //   1. Firebase Auth hesabı — uid + e-posta + sağlayıcı bağları. Silme
    //      istemciye bırakılmıştı (`UserViewModel.performFirebaseDelete`).
    //      İstemciye bırakılan bir silme, silme değil DİLEKTİR: uygulama o an
    //      kapanırsa, `requiresRecentLogin` düşerse ya da oyuncu alert'i
    //      kapatırsa hesap Firebase'de KALIR. Sunucu artık kendi tarafını
    //      kendisi kapatır; istemcinin ikinci çağrısı yalnız yedek olur.
    //   2. Redis LFA sıralama zset'leri — üye dizesinin İÇİNDE `userId` düz
    //      metin durur (`{score}:{aps}:{ts}:{userId}`). Yani silinmiş oyuncunun
    //      adı günlük/haftalık/aylık tabloda YAŞAMAYA devam ediyordu. Gizlilik
    //      politikasının "kalıcı olarak silinir" cümlesi bu iz için
    //      karşılıksızdı ve kimse görmediği için sessizdi.
    //
    // ⚠ İKİSİ DE TRANSACTION DIŞINDA — DB dışı kaynak `$transaction`a giremez
    // (guest-prune.service.ts'teki aynı gerekçe). Ve İKİSİ DE NON-FATAL:
    // Firebase ya da Redis düşünce hesap silme BAŞARISIZ OLMAMALI, yoksa
    // gizlilik sözü üçüncü parti uptime'ına bağlanır — üstelik DB satırı
    // ZATEN gitmiştir, "başarısız" demek oyuncuya YALAN söylemek olurdu.
    // Yutulan hata `logger.warn` ile görünür kalır.
    try {
      await admin.auth().deleteUser(id);
    } catch (error) {
      logger.warn('user.delete.firebase_failed', {
        id,
        error: String((error as Error)?.message ?? error),
      });
    }

    // Sıralama izi + LFA durum izi (`lfa:state:{uid}`, flag) — tek çekirdek (F18.2).
    await purgeLfaTrace(id);

    logger.info('user.delete.success', { id });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'User');
  }
}

/**
 * 🔴 TOPLU LİSTEDE DÖNEN ALANLAR — AÇIK LİSTE, "hepsi" DEĞİL (2026-08-30).
 *
 * ═══ KUSUR ═══════════════════════════════════════════════════════════════
 * `listUsers` `prisma.user.findMany` çağrısını **`select`siz** yapıyordu ⇒
 * tüm skaler kolonlar dönüyordu: `email` · `birthDate` · **`identities`**.
 * Sonuncusu en keskini — prod'da ölçüldü (yalnız anahtar adları): üst
 * anahtarlar `anonymous · email · apple.com · google.com`, her biri sağlayıcı
 * **özne kimliklerini** taşıyan bir dizi. Bunlar servisler arası kalıcı
 * bağlayıcılardır ve bir LİSTE ucuna ait değildir.
 *
 * ═══ BUGÜN CANLI DEĞİL — VE BU KURULU BİR TEHLİKE ═══════════════════════
 * Kapı `requirePermission('user/READ')` ve `allowRoles` **boş**. Prod ölçümü
 * (salt-okur): `USER` rolü yalnız `user/OWN_READ|OWN_UPDATE|OWN_DELETE`
 * taşıyor ve `Permission` tablosunda **toplam 3 satır** var — `user/READ`
 * diye bir izin **yok**. `SUPER_ADMIN` taşıyan kullanıcı da **0**.
 * ⇒ Uç bugün **herkese 403**.
 *
 * 🔴 AMA `SUPER_ADMIN` her kapıyı kısa devre yapar (`permission.service.ts`).
 * Reader'ın kovasında bekleyen rol atama SUPER_ADMIN olarak yapılırsa, bu uç
 * **aynı gün** tüm tabanın e-postalarını ve sağlayıcı kimliklerini döker.
 * Bu yüzden kapıya değil **VERİYE** dayanan bir savunma kondu: rol kimde
 * olursa olsun, toplu liste bu alanları taşımaz.
 *
 * ⚠ SINIR (yazılı): `birthDate` ve `identities` **tekil** okumada erişilebilir
 * kalır (`GET /users/:id`, self-or-admin kapılı) — kapatılan şey **toplu
 * dökümdür**, erişim değil. Destek işi için `email` bilerek KALDI.
 * ⚠ Sıralama/cursor sözleşmesi korundu: `USER_SORT_CFG` yalnız `createdAt`
 * ve `id` kullanıyor, ikisi de listede.
 */
const LISTE_ALANLARI = {
  id: true,
  username: true,
  email: true,
  name: true,
  avatarUrl: true,
  nameColor: true,
  provider: true,
  platform: true,
  status: true,
  isVerified: true,
  isSuspended: true,
  suspendedAt: true,
  isBot: true,
  isGuest: true,
  linkedAt: true,
  identityNamedAt: true,
  showcaseSlotBonus: true,
  createdAt: true,
  updatedAt: true,
  lastLoginAt: true,
} as const;

export async function listUsers(req: ListItemRequest) {
  try {
    const { search, query, cursor, limit, sort } = req.query;
    logger.debug('user.list.start', {
      search,
      query,
      cursor,
      limit,
      sort,
    });
    const baseWhere = buildWhere({
      search,
      query,
      searchFields: [],
    });
    const where = {
      ...baseWhere,
    };
    const orderByRaw = buildOrderBy(sort, USER_SORT_CFG, USER_CURSOR_DEFAULTS);
    const take = Math.max(1, Math.min(Number(limit ?? 20), 100));
    const result = await listWithCursorKeyset({
      prismaFindMany: args =>
        prisma.user.findMany({ ...(args as Prisma.UserFindManyArgs), select: LISTE_ALANLARI }),
      sortCfg: USER_SORT_CFG,
      cursorDefaults: USER_CURSOR_DEFAULTS,
      where,
      orderByRaw,
      cursor: cursor ? String(cursor) : undefined,
      limit: take,
    });
    // 🔴 GÖVDE DEĞİL SAYI LOGLANIR (2026-08-30) — eski satır `{ result }`
    // yazıyordu, yani HER başarılı çağrıda tüm satırlar (e-posta ·
    // `identities` · doğum tarihi) düz metin olarak diske düşüyordu.
    // K-9'un birebir aynı sınıfı, makbuz yerine OYUNCU PII'si; ve redaksiyon
    // deseni bu alanları tanımıyor (`email`/`identities` sır anahtarı değil).
    logger.info('user.list.success.cursor', { count: result?.data?.length ?? 0 });
    return result;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'User');
  }
}

export async function getUserMemoryCore(id: string) {
  try {
    logger.debug('user.memoryCore.get.start', { id });
    const isAdmin = hasRole('ADMIN');
    if (!isAdmin && id !== getSecureContext()?.userId) {
      throw new HttpError(403, 'Forbidden', { reason: 'NOT_ALLOWED' });
    }

    let memoryCore = await prisma.memoryCore.findUnique({
      where: { userId: id },
    });

    if (!memoryCore) {
      await createMemoryCore(id);
    }
    const memoryCoreWithBtc = await getMemoryCoreByUserId(id);
    logger.info('user.memoryCore.get.success', { id, found: Boolean(memoryCoreWithBtc) });

    return { data: memoryCoreWithBtc };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'User');
  }
}

export async function getUserByUsername(username: string) {
  return await prisma.user.findUnique({
    where: { username },
  });
}

export async function existsByUsername(username: string) {
  const user = await prisma.user.findUnique({
    where: { username },
    select: { id: true },
  });
  return Boolean(user);
}

export async function existsByEmail(email: string) {
  // YAZIMDAN BAĞIMSIZ (2026-08-08, T0-8 korkuluk testinin yakaladığı açık):
  // e-posta kimliği büyük/küçük harf taşımaz ama DB araması birebir yapılırsa
  // taşır. Firebase kendi tarafında normalize eder; burası ham yazımla
  // ararsa ikisi AYNI hesaba zıt cevap verir ve "DB'de yok + Firebase'de
  // var" sahte-yetim doğar — yetim onarımı da GERÇEK kullanıcının Firebase
  // kaydını silerdi. 2026-08-05 "büyük harfli e-posta kayıt katiliydi"
  // sınıfının sunucu tarafındaki son ayağı budur.
  const user = await prisma.user.findFirst({
    where: { email: { equals: email.trim(), mode: 'insensitive' } },
    select: { id: true },
  });
  return Boolean(user);
}

export async function getUserCount() {
  try {
    logger.debug('user.count.start');
    const count = await prisma.user.count();
    logger.info('user.count.success', { count });
    return count;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'User.count');
  }
}
