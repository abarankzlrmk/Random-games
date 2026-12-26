import type { GameId } from '../types/arcade';

export type Lang = 'tr' | 'en';
export type RankKey =
  | 'sleepy'
  | 'warmup'
  | 'impulse'
  | 'hairTrigger'
  | 'neuro'
  | 'noBlink'
  | 'splitSecond'
  | 'sus'
  | 'glitch'
  | 'singularity';

const LANG_KEY = 'anlik_arcade_lang_v1';

function readStoredLang(): Lang {
  try {
    const raw = localStorage.getItem(LANG_KEY);
    if (raw === 'en' || raw === 'tr') return raw;
  } catch {
    // ignore storage errors
  }
  return 'tr';
}

let currentLang: Lang = readStoredLang();

export function getCurrentLang(): Lang {
  return currentLang;
}

export function setCurrentLang(lang: Lang): void {
  currentLang = lang;
  try {
    localStorage.setItem(LANG_KEY, lang);
  } catch {
    // ignore storage errors
  }
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lang;
  }
}

export interface GameText {
  title: string;
  subtitle: string;
  tagline: string;
  badge: string;
  controlsHint: string;
}

export interface Translations {
  brandSubtitle: string;
  defaultPlayer: string;
  play: string;
  scores: string;
  personalBest: string;
  rank1: string;
  totalPoints: string;
  editNickname: string;
  mute: string;
  unmute: string;
  toggleThemeLight: string;
  toggleThemeDark: string;
  backToHub: string;
  score: string;
  best: string;
  bestShort: (val: string) => string;
  newRecordShort: string;
  newRecordFull: string;
  newRank1Badge: string;
  gameOver: string;
  combo: string;
  rank: string;
  syncing: string;
  syncedOnline: string;
  savedOffline: string;
  playAgain: string;
  leaderboard: string;
  refresh: string;
  close: string;
  globalTop15: string;
  localTop10: string;
  yourBest: string;
  yourRank: (r: number) => string;
  tryTop15: string;
  notInTop10: string;
  loadingBoard: string;
  updatingBoard: string;
  emptyBoardTitle: string;
  emptyBoardSub: string;
  youBadge: string;
  maxCombo: string;
  playGameBtn: (title: string) => string;
  overallTab: string;
  overallTitle: string;
  overallSubtitle: string;
  overallTop20: string;
  overallLocalTop10: string;
  gamesPlayedLabel: (played: number, total: number) => string;
  yourOverallRank: (r: number) => string;
  tryOverallTop20: string;
  outsideTopNotice: string;
  nickWelcomeTitle: string;
  nickEditTitle: string;
  nickSubtitle: string;
  nickLabel: string;
  nickPlaceholder: string;
  nickError: string;
  nickRandomTitle: string;
  nickSave: string;
  nickEnter: string;
  ranks: Record<RankKey, string>;
  randomNicks: string[];
  games: Record<GameId, GameText>;
  phaseLabels: readonly [string, string, string, string, string];
  phaseBadge: (num: number) => string;
  tapSpace: string;
  startClickPrompt: string;
  startTapPrompt: string;
  // Auth & Guest Mode
  authSignInSignUp: string;
  authTabLogin: string;
  authTabSignup: string;
  authTitleLogin: string;
  authTitleSignup: string;
  authSubtitle: string;
  authContinueGoogle: string;
  authOrEmail: string;
  authEmailLabel: string;
  authEmailPlaceholder: string;
  authEmailNote: string;
  authPasswordLabel: string;
  authPasswordPlaceholder: string;
  authUsernameLabel: string;
  authUsernamePlaceholder: string;
  authUsernameHint: string;
  authSubmitLogin: string;
  authSubmitSignup: string;
  authErrSupabaseMissing: string;
  authErrUsernameShort: string;
  authErrUsernameLong: string;
  authErrUsernameTaken: string;
  authErrEmailInvalid: string;
  authErrEmailTaken: string;
  authErrPasswordShort: string;
  authErrInvalidCreds: string;
  authErrUnknown: string;
  chooseUsernameTitle: string;
  chooseUsernameSubtitle: string;
  chooseUsernameBtn: string;
  accountTitle: string;
  accountRenameLabel: string;
  accountRenameBtn: string;
  accountRenamedOk: string;
  accountSignOut: string;
  accountSyncedHint: string;
  guestBadge: string;
  guestSavedLocal: string;
  guestSignInToRank: string;
  nudgeTitle: string;
  nudgeSubtitle: string;
  nudgeCta: string;
  nudgeLater: string;
  // Phase 1-4 Additions
  forgotPassword: string;
  resetEmailSent: string;
  sendResetLink: string;
  backToLogin: string;
  showPassword: string;
  hidePassword: string;
  pause: string;
  pausedTitle: string;
  resume: string;
  restart: string;
  practiceMode: string;
  practiceBadge: string;
  rankedMode: string;
  periodAll: string;
  periodWeekly: string;
  periodDaily: string;
  dailyChallengeTitle: string;
  dailyChallengeSub: string;
  dailyChallengePlay: string;
  dailyCompleted: string;
  resetsIn: string;
  streakDays: (n: number) => string;
  questsTitle: string;
  achievementsTitle: string;
  profileTitle: string;
  shareScoreBtn: string;
  challengeFriendBtn: string;
  challengeBanner: (name: string, target: string) => string;
  challengeBeaten: (name: string) => string;
  downloadCard: string;
  copyChallengeLink: string;
  copiedLink: string;
  gauntletTitle: string;
  gauntletSub: string;
  gauntletPlay: string;
  partyTitle: string;
  partySub: string;
  partyPlay: string;
  newBadge: string;
  allGamesFilter: string;
  categoryLabels: Record<'speed' | 'precision' | 'rhythm' | 'composure', string>;
}

export const TRANSLATIONS: Record<Lang, Translations> = {
  tr: {
    brandSubtitle: '6 viral refleks oyunu',
    defaultPlayer: 'Oyuncu',
    play: 'Oyna',
    scores: 'Skorlar',
    personalBest: 'Kişisel Rekor',
    rank1: '#1 Rekor',
    totalPoints: 'Toplam Puan',
    editNickname: 'Takma adı düzenle',
    mute: 'Sesi kapat',
    unmute: 'Sesi aç',
    toggleThemeLight: 'Açık temaya geç',
    toggleThemeDark: 'Koyu temaya geç',
    backToHub: "Hub'a Dön",
    score: 'Skor',
    best: 'Rekorun',
    bestShort: (val) => `En iyi ${val}`,
    newRecordShort: 'REKOR!',
    newRecordFull: 'YENİ KİŞİSEL REKOR!',
    newRank1Badge: 'YENİ #1 LİDER!',
    gameOver: 'OYUN BİTTİ',
    combo: 'Kombo',
    rank: 'Sıra',
    syncing: 'Canlı sıralamaya gönderiliyor…',
    syncedOnline: 'Canlı Sıralamaya Kaydedildi',
    savedOffline: 'Çevrimdışı / Yerel Kayıt',
    playAgain: 'Tekrar Oyna',
    leaderboard: 'Skor Tablosu',
    refresh: 'Yenile',
    close: 'Kapat',
    globalTop15: 'Küresel En İyi 15',
    localTop10: 'Yerel En İyi 10',
    yourBest: 'En İyi Skorun',
    yourRank: (r) => `Sıralaman: #${r}`,
    tryTop15: 'İlk 15’e girmeye çalış',
    notInTop10: 'Henüz İlk 10’da değilsin',
    loadingBoard: 'Sıralama yükleniyor…',
    updatingBoard: 'Güncelleniyor…',
    emptyBoardTitle: 'Henüz küresel skor yok',
    emptyBoardSub: 'İlk rekoru sen kır ve zirveye otur!',
    youBadge: 'Sen',
    maxCombo: 'Maks Kombo',
    playGameBtn: (title) => `${title} Oyna`,
    overallTab: 'Genel Sıralama',
    overallTitle: 'Toplam Puan Sıralaması',
    overallSubtitle: 'Her oyundaki en iyi skorların toplamı',
    overallTop20: 'Küresel En İyi 20',
    overallLocalTop10: 'Yerel En İyi 10',
    gamesPlayedLabel: (p, total) => `${p}/${total} oyun`,
    yourOverallRank: (r) => `Genel Sıran: #${r}`,
    tryOverallTop20: 'İlk 20’ye girmeye çalış',
    outsideTopNotice: 'İlk 20 dışındasın — güncel yerin:',
    nickWelcomeTitle: 'Hoş Geldin, Şampiyon',
    nickEditTitle: 'Oyuncu Adını Düzenle',
    nickSubtitle: 'Skor tablolarında bu isimle yarışacaksın.',
    nickLabel: 'Takma Ad (Nickname)',
    nickPlaceholder: 'Örn: RefleksBeyi',
    nickError: 'En az 2 karakterli bir takma ad gir.',
    nickRandomTitle: 'Rastgele isim üret',
    nickSave: 'Kaydet',
    nickEnter: 'Reflexa’ya Gir',
    ranks: {
      sleepy: 'Uykulu',
      warmup: 'Isınıyor',
      impulse: 'İmpuls',
      hairTrigger: 'Tetikte',
      neuro: 'Nöro',
      noBlink: 'Göz Kırpmaz',
      splitSecond: 'Salise Avcısı',
      sus: 'Hile Gibi',
      glitch: 'Sistem Hatası',
      singularity: 'Singularity',
    },
    randomNicks: [
      'RefleksAvcısı',
      'ReflexaPro',
      'KeskinGöz',
      'HızlıParmak',
      'NeonUsta',
      'KılPayıPro',
      'SıfırHata',
      'KomboKralı',
      'PikselNinja',
      'TurboTık',
    ],
    games: {
      'bottle-streak': {
        title: 'Şişe Serisi',
        subtitle: 'Keskin Nişan Serisi',
        tagline: 'Giderek hızlanan lazer hattındaki şişeleri parçala, sahte bombalara sakın dokunma.',
        badge: 'SONSUZ',
        controlsHint: 'Tıkla / Space: Ateş Et',
      },
      'razor-gap': {
        title: 'İnce Geçit',
        subtitle: 'Milisaniye Atılışı',
        tagline: 'Kapanan lazer kapılarından tam anında geç. Kıl payı geçişe ekstra bonus!',
        badge: 'KIL PAYI',
        controlsHint: 'Tıkla / Space: Atıl',
      },
      'perfect-stack': {
        title: 'Mükemmel İstif',
        subtitle: 'Kule Hizalama',
        tagline: 'Kayan blokları tam hizada bırak. Arka arkaya 3 tam isabet bloğu genişletir.',
        badge: 'SERİ',
        controlsHint: 'Tıkla / Space: Bırak',
      },
      'pulse-lock': {
        title: 'Tam Zamanında',
        subtitle: 'Halka Kilidi',
        tagline: 'Dönen ibreyi küçülen hedefin tam sarı çekirdeğinde durdur.',
        badge: 'KRİTİK x3',
        controlsHint: 'Tıkla / Space: Kilitle',
      },
      'blade-orbit': {
        title: 'Bıçak Çarkı',
        subtitle: 'Dönen Hedef',
        tagline: 'Ters yöne zıplayan çarka bıçak fırlat, diğer bıçaklara çarpma.',
        badge: 'AŞAMALI',
        controlsHint: 'Tıkla / Space: Fırlat',
      },
      'overcharge-gauge': {
        title: 'Ölçer Patlaması',
        subtitle: 'Aşırı Yük Kontrolü',
        tagline: 'İbreyi hareketli yeşil bölgede durdur. Kırmızıya basarsan patlar!',
        badge: '3 KALKAN',
        controlsHint: 'Tıkla / Space: Durdur',
      },
      'signal-snap': {
        title: 'F1 Işık',
        subtitle: 'Milisaniye Çıkış',
        tagline: '5 kırmızı ışık yeşile döndüğü an bas! Sahte sarı ışığa sakın kanma.',
        badge: 'MS TESTİ',
        controlsHint: 'Tıkla / Space: Çıkış',
      },
      'color-clash': {
        title: 'Renk Tuzağı',
        subtitle: 'Stroop Zihin Refleksi',
        tagline: 'Kelime ile yazı rengi eşleşince bas; uyumsuz tuzaklarda sabret!',
        badge: 'ZİHİN',
        controlsHint: 'Tıkla / Space: Eşleşince Bas',
      },
      'twin-lane': {
        title: 'İkiz Şerit',
        subtitle: 'Anlık Şerit Değişimi',
        tagline: 'Tek tıkla şerit değiştir, lazer bariyerlerden kaç ve altın küreleri topla.',
        badge: 'HIZLI',
        controlsHint: 'Tıkla / Space: Şerit Değiştir',
      },
      'echo-grid': {
        title: 'Nabız Izgarası',
        subtitle: '3×3 Matris Kilidi',
        tagline: 'Tarayıcı imleç yanan hücredeyken kilitle, süre dolmadan kombo yap!',
        badge: 'MATRİS',
        controlsHint: 'Tıkla / Space: Kilitle',
      },
      'memory-flash': {
        title: 'Hafıza Zinciri',
        subtitle: '4×4 Görsel Hafıza',
        tagline: 'Kısa süre parlayan hücreleri aklında tut, süre bitmeden hepsini seç!',
        badge: 'HAFIZA',
        controlsHint: 'Hücrelere Dokun',
      },
      'quick-split': {
        title: 'Hızlı Karar',
        subtitle: 'Zihinsel Hız Testi',
        tagline: 'İki işlemden büyük olan tarafa anında dokun; her turda süre kısalır!',
        badge: 'ZİHİN HIZI',
        controlsHint: 'Sol / Sağ Dokun (← / →)',
      },
      'split-mind': {
        title: 'Çift Odak',
        subtitle: 'İki Tarafı Birden Yönet',
        tagline: 'Sol ve sağ şeritleri aynı anda yönet; iki tarafı da engellerden koru!',
        badge: 'ÇİFT EL',
        controlsHint: 'Sol / Sağ Dokun (A / D)',
      },
      'power-leap': {
        title: 'Güç Sıçrayışı',
        subtitle: 'Basılı Tut & Bırak',
        tagline: 'Basılı tutarak güç doldur, tam doğru anda bırakıp platforma atla!',
        badge: 'BAS & BIRAK',
        controlsHint: 'Basılı Tut & Bırak / Space',
      },
      'aim-trainer': {
        title: 'Hedef Avı',
        subtitle: 'Keskin Nişan & Hız',
        tagline: 'Küçülen hedefleri tam merkezden vur, kırmızı X tuzaklara dokunma!',
        badge: 'NİŞAN',
        controlsHint: 'Hedeflere Tıkla / Dokun',
      },
      'number-rush': {
        title: 'Sayı Avı',
        subtitle: '1 → 16 Hız Matrisi',
        tagline: 'Karışık 4×4 tablodaki sayılara 1’den 16’ya kadar en hızlı şekilde dokun!',
        badge: '1 → 16',
        controlsHint: 'Sırayla Dokun (1→16)',
      },
      'reverse-reflex': {
        title: 'Ters Refleks',
        subtitle: 'Yön Algı Testi',
        tagline: 'Yeşil okta aynı yöne, kırmızı okta ters yöne anında bas!',
        badge: 'TERS YÖN',
        controlsHint: 'Ok Tuşları / WASD / Kaydır',
      },
    },
    phaseLabels: ['', 'HIZLANIYOR!', 'TEMPO ARTTI!', 'ATEŞ HATTINDA!', 'DELİ MODU!'],
    phaseBadge: (n) => `FAZ ${n}`,
    tapSpace: 'DOKUN / SPACE',
    startClickPrompt: 'Başlamak için tıkla',
    startTapPrompt: 'Başlamak için dokun',
    authSignInSignUp: 'Giriş / Kayıt',
    authTabLogin: 'Giriş Yap',
    authTabSignup: 'Kayıt Ol',
    authTitleLogin: 'Hesabına Giriş Yap',
    authTitleSignup: '10 Saniyede Kayıt Ol',
    authSubtitle: 'Skorların tüm cihazlarda kaydedilsin ve canlı sıralamada yarış.',
    authContinueGoogle: 'Google ile Devam Et',
    authOrEmail: 'veya e-posta ile',
    authEmailLabel: 'E-posta',
    authEmailPlaceholder: 'ornek@mail.com',
    authEmailNote: 'Şifreni unutursan sıfırlama için geçerli bir e-posta kullan.',
    authPasswordLabel: 'Şifre',
    authPasswordPlaceholder: 'En az 6 karakter',
    authUsernameLabel: 'Benzersiz Takma Ad',
    authUsernamePlaceholder: 'Örn: RefleksBeyi',
    authUsernameHint: 'En fazla 14 karakter. Tüm oyuncular arasında tekildir.',
    authSubmitLogin: 'Giriş Yap',
    authSubmitSignup: 'Kayıt Ol ve Başla',
    authErrSupabaseMissing: 'Sunucu bağlantısı yapılandırılmadı.',
    authErrUsernameShort: 'Takma ad en az 2 karakter olmalı.',
    authErrUsernameLong: 'Takma ad en fazla 14 karakter olabilir.',
    authErrUsernameTaken: 'Bu takma ad zaten alınmış. Başka bir tane dene.',
    authErrEmailInvalid: 'Geçerli bir e-posta adresi gir.',
    authErrEmailTaken: 'Bu e-posta ile zaten bir hesap var. Giriş yapmayı dene.',
    authErrPasswordShort: 'Şifre en az 6 karakter olmalı.',
    authErrInvalidCreds: 'E-posta veya şifre hatalı.',
    authErrUnknown: 'İşlem tamamlanamadı. Lütfen tekrar dene.',
    chooseUsernameTitle: 'Benzersiz Takma Adını Seç',
    chooseUsernameSubtitle: 'Sıralamalarda ve skor kartlarında bu isimle görüneceksin.',
    chooseUsernameBtn: 'Kaydet ve Devam Et',
    accountTitle: 'Oyuncu Hesabı',
    accountRenameLabel: 'Takma Adı Değiştir',
    accountRenameBtn: 'Güncelle',
    accountRenamedOk: 'Takma ad güncellendi.',
    accountSignOut: 'Çıkış Yap',
    accountSyncedHint: 'Skorların hesabına bağlı ve güvenle saklanıyor.',
    guestBadge: 'Misafir',
    guestSavedLocal: 'Yerel kaydedildi (sıralama için giriş yap)',
    guestSignInToRank: 'Sıralamaya Gir',
    nudgeTitle: 'Puanların kaydedilsin, sıralamada yerini al!',
    nudgeSubtitle: 'Şimdiye kadarki yerel rekorların otomatik olarak hesabına aktarılır.',
    nudgeCta: 'Giriş Yap / Kayıt Ol',
    nudgeLater: 'Daha sonra',
    forgotPassword: 'Şifremi unuttum',
    resetEmailSent: 'Şifre sıfırlama bağlantısı e-posta adresine gönderildi.',
    sendResetLink: 'Sıfırlama Bağlantısı Gönder',
    backToLogin: 'Girişe dön',
    showPassword: 'Şifreyi göster',
    hidePassword: 'Şifreyi gizle',
    pause: 'Duraklat',
    pausedTitle: 'Oyun Duraklatıldı',
    resume: 'Devam Et',
    restart: 'Yeniden Başlat',
    practiceMode: 'Pratik Modu',
    practiceBadge: 'PRATİK (SKORSUZ)',
    rankedMode: 'Sıralamalı',
    periodAll: 'Tüm Zamanlar',
    periodWeekly: 'Haftalık',
    periodDaily: 'Bugün',
    dailyChallengeTitle: 'Günlük Mücadele',
    dailyChallengeSub: 'Herkes aynı parkurda yarışır',
    dailyChallengePlay: 'Oyna',
    dailyCompleted: 'Bugün Tamamlandı',
    resetsIn: 'Sıfırlanma:',
    streakDays: (n) => `${n} Gün Seri`,
    questsTitle: 'Görevler & Rozetler',
    achievementsTitle: 'Başarımlar',
    profileTitle: 'Profil',
    shareScoreBtn: 'Skor Kartı',
    challengeFriendBtn: 'Meydan Oku',
    challengeBanner: (name, target) => `${name} meydan okuyor — Hedef: ${target}`,
    challengeBeaten: (name) => `${name} adlı oyuncunun rekorunu kırdın!`,
    downloadCard: 'PNG İndir',
    copyChallengeLink: 'Meydan Okuma Linkini Kopyala',
    copiedLink: 'Link kopyalandı!',
    gauntletTitle: 'Günlük Maraton',
    gauntletSub: 'Günlük 4 oyun • Yanana kadar',
    gauntletPlay: 'Maratonu Başlat',
    partyTitle: '1v1 / Parti Odası',
    partySub: 'Yanana kadar + Düello geçmişi',
    partyPlay: 'Oda Kur / Katıl',
    newBadge: 'YENİ',
    allGamesFilter: 'Tümü',
    categoryLabels: {
      speed: 'Hız',
      precision: 'Hassasiyet',
      rhythm: 'Ritim',
      composure: 'Kontrol',
    },
  },
  en: {
    brandSubtitle: '6 viral reflex games',
    defaultPlayer: 'Player',
    play: 'Play',
    scores: 'Scores',
    personalBest: 'Personal Best',
    rank1: '#1 High Score',
    totalPoints: 'Total Rating',
    editNickname: 'Edit nickname',
    mute: 'Mute sound',
    unmute: 'Unmute sound',
    toggleThemeLight: 'Switch to light theme',
    toggleThemeDark: 'Switch to dark theme',
    backToHub: 'Back to Hub',
    score: 'Score',
    best: 'Best',
    bestShort: (val) => `Best ${val}`,
    newRecordShort: 'NEW BEST!',
    newRecordFull: 'NEW PERSONAL BEST!',
    newRank1Badge: 'NEW #1 LEADER!',
    gameOver: 'GAME OVER',
    combo: 'Combo',
    rank: 'Rank',
    syncing: 'Syncing to live leaderboard…',
    syncedOnline: 'Saved to Live Board',
    savedOffline: 'Saved Offline / Local',
    playAgain: 'Play Again',
    leaderboard: 'Leaderboard',
    refresh: 'Refresh',
    close: 'Close',
    globalTop15: 'Global Top 15',
    localTop10: 'Local Top 10',
    yourBest: 'Your Best',
    yourRank: (r) => `Your Rank: #${r}`,
    tryTop15: 'Aim for the Top 15',
    notInTop10: 'Not in Top 10 yet',
    loadingBoard: 'Loading leaderboard…',
    updatingBoard: 'Updating…',
    emptyBoardTitle: 'No global scores yet',
    emptyBoardSub: 'Be the first to claim the #1 spot!',
    youBadge: 'You',
    maxCombo: 'Max Combo',
    playGameBtn: (title) => `Play ${title}`,
    overallTab: 'Overall',
    overallTitle: 'Total Score Leaderboard',
    overallSubtitle: 'Sum of personal bests across all games',
    overallTop20: 'Global Top 20',
    overallLocalTop10: 'Local Top 10',
    gamesPlayedLabel: (p, total) => `${p}/${total} games`,
    yourOverallRank: (r) => `Overall Rank: #${r}`,
    tryOverallTop20: 'Aim for the Top 20',
    outsideTopNotice: 'Outside Top 20 — your current rank:',
    nickWelcomeTitle: 'Welcome, Challenger',
    nickEditTitle: 'Edit Player Name',
    nickSubtitle: 'This name appears on the global leaderboards.',
    nickLabel: 'Nickname',
    nickPlaceholder: 'e.g. ReflexAce',
    nickError: 'Enter at least 2 characters.',
    nickRandomTitle: 'Generate random nickname',
    nickSave: 'Save',
    nickEnter: 'Enter Reflexa',
    ranks: {
      sleepy: 'Sleepy',
      warmup: 'Warmup',
      impulse: 'Impulse',
      hairTrigger: 'Hair-Trigger',
      neuro: 'Neuro',
      noBlink: 'No-Blink',
      splitSecond: 'Split-Second',
      sus: 'Sus',
      glitch: 'Glitch',
      singularity: 'Singularity',
    },
    randomNicks: [
      'ReflexAce',
      'SnapLegend',
      'SharpEye',
      'QuickTap',
      'NeonPro',
      'ClutchKing',
      'ZeroMiss',
      'ComboRush',
      'PixelNinja',
      'TurboClick',
    ],
    games: {
      'bottle-streak': {
        title: 'Bottle Streak',
        subtitle: 'Precision Shot Streak',
        tagline: 'Shatter bottles on an ever-faster laser line. Never hit a decoy bomb.',
        badge: 'ENDLESS',
        controlsHint: 'Tap / Space: Shoot',
      },
      'razor-gap': {
        title: 'Razor Gap',
        subtitle: 'Millisecond Dash',
        tagline: 'Thread the needle through closing gates. Close calls earn bonus!',
        badge: 'CLOSE CALL',
        controlsHint: 'Tap / Space: Dash',
      },
      'perfect-stack': {
        title: 'Perfect Stack',
        subtitle: 'Tower Alignment',
        tagline: 'Drop sliding blocks squarely. 3 exact hits widen your slab.',
        badge: 'FEVER',
        controlsHint: 'Tap / Space: Drop',
      },
      'pulse-lock': {
        title: 'Pulse Lock',
        subtitle: 'Orbit Precision',
        tagline: 'Stop the spinning indicator dead center on the bright core.',
        badge: 'CRIT x3',
        controlsHint: 'Tap / Space: Lock',
      },
      'blade-orbit': {
        title: 'Blade Orbit',
        subtitle: 'Spinning Disc',
        tagline: 'Launch blades into open slots without colliding with obstacles.',
        badge: 'STAGES',
        controlsHint: 'Tap / Space: Throw',
      },
      'overcharge-gauge': {
        title: 'Overcharge',
        subtitle: 'Pressure Control',
        tagline: 'Stop the needle in the moving green zone. Red explodes the core!',
        badge: '3 SHIELDS',
        controlsHint: 'Tap / Space: Stop',
      },
      'signal-snap': {
        title: 'Signal Snap',
        subtitle: 'Millisecond Start',
        tagline: 'Tap the instant 5 red lights turn green! Don’t fall for amber feints.',
        badge: 'MS TEST',
        controlsHint: 'Tap / Space: Launch',
      },
      'color-clash': {
        title: 'Color Clash',
        subtitle: 'Stroop Reflex',
        tagline: 'Tap only when the word matches its ink color; hold back on traps!',
        badge: 'MIND',
        controlsHint: 'Tap / Space: Match Only',
      },
      'twin-lane': {
        title: 'Twin Lane',
        subtitle: 'Instant Lane Snap',
        tagline: 'Tap to switch neon lanes, dodge laser barriers and collect gold orbs.',
        badge: 'FAST',
        controlsHint: 'Tap / Space: Switch Lane',
      },
      'echo-grid': {
        title: 'Pulse Grid',
        subtitle: '3×3 Matrix Lock',
        tagline: 'Lock the cell right when the reticle sweeps over a lit square!',
        badge: 'MATRIX',
        controlsHint: 'Tap / Space: Lock Cell',
      },
      'memory-flash': {
        title: 'Memory Flash',
        subtitle: '4×4 Visual Recall',
        tagline: 'Memorize the briefly lit tiles and tap every one before time runs out!',
        badge: 'MEMORY',
        controlsHint: 'Tap Matching Tiles',
      },
      'quick-split': {
        title: 'Quick Split',
        subtitle: 'Rapid Mental Math',
        tagline: 'Pick the higher expression instantly under a shrinking timer!',
        badge: 'BRAIN SPEED',
        controlsHint: 'Tap Left / Right (← / →)',
      },
      'split-mind': {
        title: 'Split Mind',
        subtitle: 'Dual-Side Multitask',
        tagline: 'Control both left and right runners at once and dodge every barrier!',
        badge: 'DUAL HAND',
        controlsHint: 'Tap Left / Right (A / D)',
      },
      'power-leap': {
        title: 'Power Leap',
        subtitle: 'Hold & Release Jump',
        tagline: 'Hold to charge power and release at the exact moment to land on target!',
        badge: 'HOLD & DROP',
        controlsHint: 'Hold & Release / Space',
      },
      'aim-trainer': {
        title: 'Aim Trainer',
        subtitle: 'Snap Reflex & Precision',
        tagline: 'Hit shrinking bullseyes fast while avoiding red X decoys!',
        badge: 'AIM',
        controlsHint: 'Click / Tap Targets',
      },
      'number-rush': {
        title: 'Number Rush',
        subtitle: '1 → 16 Speed Grid',
        tagline: 'Tap the shuffled 4×4 grid in ascending order from 1 to 16 as fast as you can!',
        badge: '1 → 16',
        controlsHint: 'Tap in Order (1→16)',
      },
      'reverse-reflex': {
        title: 'Reverse Reflex',
        subtitle: 'Direction Brain Test',
        tagline: 'Green arrow = press same direction. Red arrow = press opposite!',
        badge: 'FLIP',
        controlsHint: 'Arrows / WASD / Swipe',
      },
    },
    phaseLabels: ['', 'SPEEDING UP!', 'TEMPO RISING!', 'ON FIRE!', 'INSANE MODE!'],
    phaseBadge: (n) => `PHASE ${n}`,
    tapSpace: 'TAP / SPACE',
    startClickPrompt: 'Click to start',
    startTapPrompt: 'Tap to start',
    authSignInSignUp: 'Sign In / Sign Up',
    authTabLogin: 'Sign In',
    authTabSignup: 'Sign Up',
    authTitleLogin: 'Sign In to Your Account',
    authTitleSignup: 'Create Account in 10 Seconds',
    authSubtitle: 'Save your scores across devices and climb the live leaderboard.',
    authContinueGoogle: 'Continue with Google',
    authOrEmail: 'or with email',
    authEmailLabel: 'Email',
    authEmailPlaceholder: 'you@example.com',
    authEmailNote: 'Use a real email if you want password recovery.',
    authPasswordLabel: 'Password',
    authPasswordPlaceholder: 'At least 6 characters',
    authUsernameLabel: 'Unique Nickname',
    authUsernamePlaceholder: 'e.g. ReflexAce',
    authUsernameHint: 'Max 14 characters. Strictly unique across all players.',
    authSubmitLogin: 'Sign In',
    authSubmitSignup: 'Sign Up & Play',
    authErrSupabaseMissing: 'Cloud server is not configured.',
    authErrUsernameShort: 'Nickname must be at least 2 characters.',
    authErrUsernameLong: 'Nickname can be at most 14 characters.',
    authErrUsernameTaken: 'This nickname is already taken. Try another one.',
    authErrEmailInvalid: 'Please enter a valid email address.',
    authErrEmailTaken: 'An account with this email already exists. Try signing in.',
    authErrPasswordShort: 'Password must be at least 6 characters.',
    authErrInvalidCreds: 'Incorrect email or password.',
    authErrUnknown: 'Could not complete the request. Please try again.',
    chooseUsernameTitle: 'Choose Your Unique Nickname',
    chooseUsernameSubtitle: 'This name will appear on the live leaderboards.',
    chooseUsernameBtn: 'Save & Continue',
    accountTitle: 'Player Account',
    accountRenameLabel: 'Change Nickname',
    accountRenameBtn: 'Update',
    accountRenamedOk: 'Nickname updated.',
    accountSignOut: 'Sign Out',
    accountSyncedHint: 'Your scores are permanently tied to your account.',
    guestBadge: 'Guest',
    guestSavedLocal: 'Saved locally (sign in to rank globally)',
    guestSignInToRank: 'Join Leaderboard',
    nudgeTitle: 'Save your scores and climb the leaderboard!',
    nudgeSubtitle: 'Your local personal bests will be synced automatically.',
    nudgeCta: 'Sign In / Sign Up',
    nudgeLater: 'Maybe later',
    forgotPassword: 'Forgot password?',
    resetEmailSent: 'Password reset link has been sent to your email.',
    sendResetLink: 'Send Reset Link',
    backToLogin: 'Back to Sign In',
    showPassword: 'Show password',
    hidePassword: 'Hide password',
    pause: 'Pause',
    pausedTitle: 'Game Paused',
    resume: 'Resume',
    restart: 'Restart',
    practiceMode: 'Practice Mode',
    practiceBadge: 'PRACTICE (UNRANKED)',
    rankedMode: 'Ranked',
    periodAll: 'All Time',
    periodWeekly: 'Weekly',
    periodDaily: 'Today',
    dailyChallengeTitle: 'Daily Challenge',
    dailyChallengeSub: 'Everyone plays the exact same seed',
    dailyChallengePlay: 'Play',
    dailyCompleted: 'Completed Today',
    resetsIn: 'Resets in:',
    streakDays: (n) => `${n}d Streak`,
    questsTitle: 'Quests & Badges',
    achievementsTitle: 'Achievements',
    profileTitle: 'Profile',
    shareScoreBtn: 'Score Card',
    challengeFriendBtn: 'Challenge',
    challengeBanner: (name, target) => `${name} challenged you — Beat ${target}`,
    challengeBeaten: (name) => `You beat ${name}'s challenge!`,
    downloadCard: 'Download PNG',
    copyChallengeLink: 'Copy Challenge Link',
    copiedLink: 'Link copied!',
    gauntletTitle: 'Daily Marathon',
    gauntletSub: '4 daily games • Until fail',
    gauntletPlay: 'Start Marathon',
    partyTitle: '1v1 / Party Room',
    partySub: 'Until fail + Duel history',
    partyPlay: 'Create / Join Room',
    newBadge: 'NEW',
    allGamesFilter: 'All',
    categoryLabels: {
      speed: 'Speed',
      precision: 'Precision',
      rhythm: 'Rhythm',
      composure: 'Control',
    },
  },
};

export interface CanvasStrings {
  perfect: string;
  good: string;
  miss: string;
  gold: string;
  bombBlast: string;
  bombReason: string;
  whiff: string;
  whiffReason: string;
  missedBottle: string;
  missedBottleReason: string;
  endlessMode: (n: number) => string;
  bottlesProgress: (n: number) => string;
  turboWave: string;
  bottleHint: string;
  bottleStat: (n: number) => string;
  crushed: string;
  crushedReason: string;
  closeCall: string;
  gapHint: string;
  gapStat: (n: number) => string;
  stackMissReason: string;
  widened: string;
  layerLabel: (n: number) => string;
  exactStreak: (n: number) => string;
  stackHint: string;
  stackStat: (n: number) => string;
  pulseMissReason: string;
  crit3: string;
  cwDir: string;
  ccwDir: string;
  pulseHint: string;
  pulseStat: (n: number) => string;
  bladeHit: string;
  bladeHitReason: string;
  crystalBonus: string;
  stageLabel: (n: number) => string;
  leftLabel: (n: number) => string;
  stageClear: (n: number, bonus: number) => string;
  bladeHint: string;
  bladeStat: (n: number) => string;
  redBlast: string;
  redBlastReason: string;
  streakLost: string;
  shieldsLostReason: string;
  overheat: string;
  overheatReason: string;
  overpressure: string;
  redWallReason: string;
  dangerLabel: string;
  pressureShieldLabel: string;
  gaugeHint: string;
  gaugeStat: (n: number) => string;
}

export function getCanvasStrings(lang: Lang = currentLang): CanvasStrings {
  if (lang === 'en') {
    return {
      perfect: 'PERFECT',
      good: 'GOOD',
      miss: 'MISS!',
      gold: 'GOLD!',
      bombBlast: 'BOOM!',
      bombReason: 'You hit a decoy bomb',
      whiff: 'EMPTY SHOT!',
      whiffReason: 'You fired at empty air',
      missedBottle: 'MISSED!',
      missedBottleReason: 'A bottle slipped past',
      endlessMode: (n) => `${n} BOTTLES`,
      bottlesProgress: (n) => `${n} BOTTLES`,
      turboWave: 'TURBO WAVE!',
      bottleHint: 'SHOOT ON LASER',
      bottleStat: (n) => `${n} Bottles`,
      crushed: 'CRUSHED!',
      crushedReason: 'Caught in a closing gate',
      closeCall: 'CLOSE CALL!',
      gapHint: 'DASH WHEN OPEN',
      gapStat: (n) => `${n} Gates`,
      stackMissReason: 'Missed the tower completely',
      widened: 'WIDENED!',
      layerLabel: (n) => `LVL ${n}`,
      exactStreak: (n) => `EXACT STREAK: ${n}`,
      stackHint: 'DROP ON CENTER',
      stackStat: (n) => `${n} Layers`,
      pulseMissReason: 'Tapped outside the target arc',
      crit3: 'CRIT x3!',
      cwDir: 'CLOCKWISE →',
      ccwDir: '← REVERSE',
      pulseHint: 'LOCK ON GOLD CORE',
      pulseStat: (n) => `${n} Locks`,
      bladeHit: 'COLLISION!',
      bladeHitReason: 'Hit another blade',
      crystalBonus: 'CRYSTAL +100!',
      stageLabel: (n) => `STAGE ${n}`,
      leftLabel: (n) => `LEFT: ${n}`,
      stageClear: (n, b) => `STAGE ${n} CLEAR! +${b}`,
      bladeHint: 'THROW INTO OPEN GAP',
      bladeStat: (n) => `Stage ${n}`,
      redBlast: 'OVERLOAD!',
      redBlastReason: 'Detonated in the red zone',
      streakLost: 'STREAK LOST!',
      shieldsLostReason: 'Stability shields depleted',
      overheat: 'OVERHEAT!',
      overheatReason: 'Pressure hit 100% meltdown',
      overpressure: 'OVERPRESSURE!',
      redWallReason: 'Slammed the red limit wall',
      dangerLabel: 'OVERLOAD',
      pressureShieldLabel: 'PRESSURE & SHIELDS',
      gaugeHint: 'STOP IN GREEN BEFORE 100%',
      gaugeStat: (n) => `${n} Charges`,
    };
  }

  return {
    perfect: 'TAM İSABET',
    good: 'İYİ',
    miss: 'KAÇTI!',
    gold: 'ALTIN!',
    bombBlast: 'BOMBA PATLADI!',
    bombReason: 'Sahte bombayı vurdun',
    whiff: 'BOŞA ATEŞ!',
    whiffReason: 'Boşa ateş ettin',
    missedBottle: 'KAÇIRDIN!',
    missedBottleReason: 'Bir şişe kaçtı',
    endlessMode: (n) => `${n} ŞİŞE`,
    bottlesProgress: (n) => `${n} ŞİŞE`,
    turboWave: 'TURBO DALGA!',
    bottleHint: 'LAZERDE VUR',
    bottleStat: (n) => `${n} Şişe`,
    crushed: 'EZİLDİN!',
    crushedReason: 'Kapı kapanırken yakalandın',
    closeCall: 'KIL PAYI!',
    gapHint: 'GEÇİT AÇILINCA ATIL',
    gapStat: (n) => `${n} Geçit`,
    stackMissReason: 'Blok tamamen ıskaladı',
    widened: 'GENİŞLEDİ!',
    layerLabel: (n) => `KAT ${n}`,
    exactStreak: (n) => `ÜST ÜSTE TAM: ${n}`,
    stackHint: 'TAM HİZADA BIRAK',
    stackStat: (n) => `${n} Kat`,
    pulseMissReason: 'Hedef yayın dışında bastın',
    crit3: 'KRİTİK x3!',
    cwDir: 'SAAT YÖNÜ →',
    ccwDir: '← TERS YÖN',
    pulseHint: 'SARI ÇEKİRDEKTE BAS',
    pulseStat: (n) => `${n} Kilit`,
    bladeHit: 'ÇARPTI!',
    bladeHitReason: 'Başka bir bıçağa çarptın',
    crystalBonus: 'KRİSTAL +100!',
    stageLabel: (n) => `AŞAMA ${n}`,
    leftLabel: (n) => `KALAN: ${n}`,
    stageClear: (n, b) => `AŞAMA ${n} TEMİZ! +${b}`,
    bladeHint: 'BOŞ ALANA BIÇAK FIRLAT',
    bladeStat: (n) => `Aşama ${n}`,
    redBlast: 'AŞIRI YÜK PATLAMASI!',
    redBlastReason: 'Kırmızı aşırı yük bölgesinde bastın',
    streakLost: 'SERİ BOZULDU!',
    shieldsLostReason: 'Stabilite kalkanları tükendi',
    overheat: 'AŞIRI ISINMA!',
    overheatReason: 'Basınç limiti aşıldı, çekirdek patladı',
    overpressure: 'AŞIRI BASINÇ!',
    redWallReason: 'İbre kırmızı duvarda patladı',
    dangerLabel: 'AŞIRI YÜK',
    pressureShieldLabel: 'BASINÇ & KALKAN',
    gaugeHint: 'BASINÇ DOLMADAN YEŞİLDE DURDUR',
    gaugeStat: (n) => `${n} Yükleme`,
  };
}
